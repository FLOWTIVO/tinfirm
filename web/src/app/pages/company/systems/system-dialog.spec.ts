import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ExternalSystem } from '../../../api/generated/models';
import {
  aFeedSystem,
  aJiraSystem,
  aPersonalMcpServer,
  aSystem,
  aWebhookSystem,
} from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { SystemDialog } from './system-dialog';

const NETWORKS = '/api/companies/c1/networks';
const NOTES = aSystem({
  id: 'sys-notes',
  name: 'Notes',
  handle: 'notes',
  kind: 'MCP',
  baseUrl: 'https://notes.acme.test/mcp',
});

@Component({
  imports: [SystemDialog],
  template: `<app-system-dialog [(open)]="open" [system]="system" (saved)="saved = $event" />`,
})
class Host {
  open = true;
  system: ExternalSystem = NOTES;
  saved: ExternalSystem | null = null;
}

describe('SystemDialog', () => {
  let http: HttpTestingController;
  let host: Host;

  async function open(system: ExternalSystem): Promise<void> {
    TestBed.configureTestingModule({
      providers: [...provideTestHttp(), fakeCurrentCompany('ADMIN').provider],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Host);
    host = fixture.componentInstance;
    host.system = system;
    fixture.detectChanges();
    await settle();
  }

  afterEach(() => {
    http.match((r) => r.url === NETWORKS).forEach((r) => r.flush({ items: [] }));
    http.verify();
    document.querySelector('.cdk-overlay-container')?.replaceChildren();
  });

  const dialog = () => document.querySelector<HTMLElement>('[data-testid=system-dialog]')!;
  const q = (testId: string) => dialog().querySelector(`[data-testid="${testId}"]`);
  const field = (id: string) => dialog().querySelector<HTMLInputElement>(`#${id}`);

  it('is one form with all that changes, and sends only what did', async () => {
    await open(aJiraSystem({ pollIntervalSeconds: 120 }));
    expect(words(dialog())).toContain('Change Jira');
    expect(q('more-settings')).toBeNull();
    expect(field('system-runs-JIRA_DC')).toBeNull();
    // The handle never changes: the tools keep their names whatever the name.
    expect(words(field('system-name')!.closest('app-field'))).toContain('jira_…');
    expect(dialog().querySelector<HTMLSelectElement>('#system-poll-interval')!.value).toBe('120');
    // A tracker's address never changes, and the form says why.
    expect(field('system-base-url')!.disabled).toBe(true);
    expect(words(field('system-base-url')!.closest('app-field'))).toContain('It never changes');

    typeInto(field('system-name'), 'Support Jira');
    submitForm(dialog().querySelector('form'));
    await settle();
    const req = http.expectOne('/api/companies/c1/systems/sys-jira');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ name: 'Support Jira' });
    req.flush(aJiraSystem({ name: 'Support Jira' }));
    await settle();
    expect(host.saved?.name).toBe('Support Jira');
    expect(host.open).toBe(false);
  });

  it('changes an MCP server’s endpoint, warning that its accounts go (ADR-0079)', async () => {
    await open(NOTES);
    expect(field('system-base-url')!.value).toBe('https://notes.acme.test/mcp');
    expect(q('system-endpoint-warning')).toBeNull();

    typeInto(field('system-base-url'), 'https://notes.example.test/mcp');
    await settle();
    const warning = q('system-endpoint-warning');
    expect(words(warning)).toContain('Saving removes every account on this server, and its app');
    expect(warning?.getAttribute('role')).toBe('status');

    // Back to the endpoint it has: nothing to warn about.
    typeInto(field('system-base-url'), 'https://notes.acme.test/mcp');
    await settle();
    expect(q('system-endpoint-warning')).toBeNull();
  });

  it('warns that a feed’s token does not go to another host (ADR-0129)', async () => {
    await open(aFeedSystem({ feedToken: { scheme: 'BEARER', setAt: '2026-12-31T08:00:00Z' } }));
    expect(q('system-feed-token-warning')).toBeNull();
    typeInto(field('system-base-url'), 'https://feeds.example.test/a.xml');
    await settle();
    expect(words(q('system-feed-token-warning'))).toContain('Saving removes the feed’s token');
  });

  it('shows a network no longer declared as it is, and warns that another is a new endpoint', async () => {
    await open({ ...NOTES, network: { key: 'lab', name: null, declared: false } });
    http.expectOne(NETWORKS).flush({
      items: [{ key: 'office', name: 'Office (OpenVPN)', allowHttp: true }],
    });
    await settle();
    const select = dialog().querySelector<HTMLSelectElement>('select#system-network')!;
    expect(select.value).toBe('lab');
    expect(Array.from(select.options).map((o) => o.textContent?.trim())).toEqual([
      'Directly, without a network',
      'Office (OpenVPN)',
      'lab (no longer declared: nothing is sent)',
    ]);
    expect(words(select.closest('app-field'))).toContain('no longer declares this network');
    expect(q('system-endpoint-warning')).toBeNull();

    select.value = 'office';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(words(q('system-endpoint-warning'))).toContain('Saving removes every account');
  });

  it('does not take an emptied limit of a webhook that has its own', async () => {
    const hook = aWebhookSystem();
    await open({ ...hook, webhook: { ...hook.webhook!, maxPerMinute: 120 } });
    const around = () => words(field('webhook-rate')!.closest('app-field'));
    expect(around()).toContain('It can be changed, not taken away.');
    typeInto(field('webhook-rate'), '');
    submitForm(dialog().querySelector('form'));
    await settle();
    expect(around()).toContain('A whole number from 1 to 6000.');
    expect(host.open).toBe(true);
  });

  it('offers a personal server no network', async () => {
    await open(aPersonalMcpServer());
    http.expectNone(NETWORKS);
    expect(dialog().querySelector('select#system-network')).toBeNull();
  });
});
