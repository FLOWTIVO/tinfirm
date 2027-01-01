import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ExternalSystem, SystemKind } from '../../../api/generated/models';
import {
  aFeedSystem,
  aJiraSystem,
  aSlackSystem,
  aSystem,
  aWebhookSystem,
} from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  problem,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { NewSystem } from './new-system';

@Component({ selector: 'app-system-page', template: '<h1>System</h1>' })
class SystemPageStub {}

const SYSTEMS = '/api/companies/c1/systems';
const NETWORKS = '/api/companies/c1/networks';
const ASSISTANT = '/api/companies/c1/assistant';

const NOTES = aSystem({
  id: 'sys-notes',
  name: 'Notes',
  handle: 'notes',
  kind: 'MCP',
  baseUrl: 'https://notes.acme.test/mcp',
  status: 'NEW',
  oauthAvailable: false,
  app: null,
});

describe('NewSystem', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  async function open(query = ''): Promise<void> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            { path: 'c/:companyId/systems/new', component: NewSystem },
            { path: 'c/:companyId/systems/:systemId', component: SystemPageStub },
          ],
          withComponentInputBinding(),
        ),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/c/c1/systems/new${query}`);
    await settle();
  }

  afterEach(() => {
    http.match((r) => r.url === NETWORKS).forEach((r) => r.flush({ items: [] }));
    http.match((r) => r.url === ASSISTANT).forEach((r) => r.flush({ state: 'OFF' }));
    http.verify();
  });

  const el = () => harness.routeNativeElement as HTMLElement;
  const q = (testId: string) => el().querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const field = (id: string) => el().querySelector<HTMLInputElement>(`#${id}`);
  /** The field of an input: its name, the input, its hint and its error. */
  const around = (id: string) => words(field(id)?.closest('app-field'));
  const fold = () => q('more-settings')?.querySelector('button')?.getAttribute('aria-expanded');
  const url = () => TestBed.inject(Router).url;

  async function pick(kind: SystemKind): Promise<void> {
    el().querySelector<HTMLButtonElement>(`[data-kind="${kind}"]`)!.click();
    await settle();
  }

  async function openFold(): Promise<void> {
    q('more-settings')!.querySelector('button')!.click();
    await settle();
  }

  async function choose(id: string, value: string): Promise<void> {
    const select = el().querySelector<HTMLSelectElement>(`select#${id}`)!;
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await settle();
  }

  async function add(): Promise<void> {
    submitForm(el().querySelector('form#system-form'));
    await settle();
  }

  const sent = () => http.expectOne((r) => r.url === SYSTEMS && r.method === 'POST');

  async function answer(system: ExternalSystem): Promise<void> {
    sent().flush(system);
    await settle();
  }

  it('offers what to connect, and the Setup assistant first where the company has one', async () => {
    await open();
    expect([...el().querySelectorAll('h2')].map((h) => words(h))).toEqual([
      'Trackers and code',
      'Tools',
      'Chats',
      'They tell Tinfirm',
    ]);
    expect([...el().querySelectorAll('[data-kind]')].map((b) => words(b))).toEqual([
      'Jira',
      'Linear',
      'GitHub',
      'GitLab',
      'Bitbucket',
      'Other Git server',
      'MCP server',
      'Slack',
      'Teams',
      'Webhook',
      'Feed',
    ]);
    expect(q('describe-it')).toBeNull();
    http.expectOne(ASSISTANT).flush({ agentId: 'a-setup', state: 'ON', dailyCapUsd: 5 });
    await settle();
    expect(q('describe-it')).not.toBeNull();
  });

  it('adds a product: its name is there, where it runs is asked, and its page opens', async () => {
    await open();
    await pick('JIRA_CLOUD');
    expect(url()).toBe('/c/c1/systems/new?kind=JIRA_CLOUD');
    expect(words(q('page-title'))).toBe('Add Jira');
    expect(field('system-name')!.value).toBe('Jira');
    // No handle to type: the server makes it from the name (CONVENTIONS §15.2).
    expect(field('system-handle')).toBeNull();

    // On the company's own server it is another kind, and what was typed stays.
    typeInto(field('system-name'), 'Support Jira');
    field('system-runs-JIRA_DC')!.click();
    // What is typed before the address of the page has followed stays too.
    TestBed.tick();
    typeInto(field('system-base-url'), 'https://jira.old.test');
    await settle();
    expect(field('system-base-url')!.value).toBe('https://jira.old.test');
    typeInto(field('system-base-url'), '');
    expect(url()).toBe('/c/c1/systems/new?kind=JIRA_DC');
    expect(field('system-name')!.value).toBe('Support Jira');

    await add();
    expect(around('system-base-url')).toContain('Enter the address.');
    expect(document.activeElement?.id).toBe('system-base-url');
    http.expectNone(SYSTEMS);

    typeInto(field('system-base-url'), 'https://jira.acme.test');
    await add();
    const req = sent();
    expect(req.request.body).toEqual({
      name: 'Support Jira',
      kind: 'JIRA_DC',
      baseUrl: 'https://jira.acme.test',
    });
    req.flush(aJiraSystem({ id: 'sys-new', name: 'Support Jira', kind: 'JIRA_DC' }));
    await settle();
    expect(url()).toBe('/c/c1/systems/sys-new');
  });

  it.each<[string, SystemKind, ExternalSystem, string]>([
    ['a Git server on its repositories', 'GIT', aSystem({ kind: 'GIT' }), 'repositories'],
    ['an MCP server on its accounts', 'MCP', NOTES, 'accounts'],
    ['one without accounts on its tools', 'MCP', { ...NOTES, accountsRequired: false }, 'tools'],
    ['a chat on its setup', 'SLACK', aSlackSystem(), 'setup'],
  ])('opens %s, where the next step is', async (_, kind, created, tab) => {
    await open(`?kind=${kind}`);
    typeInto(field('system-name'), 'New');
    if (field('system-base-url')) typeInto(field('system-base-url'), 'https://new.acme.test/mcp');
    await add();
    await answer({ ...created, id: 'sys-new' });
    expect(url()).toBe(`/c/c1/systems/sys-new?tab=${tab}`);
  });

  it('starts over with another kind, and takes no kind it does not know', async () => {
    await open('?kind=NOPE');
    expect(q('system-start')).not.toBeNull();
    await pick('MCP');
    expect(around('system-base-url')).toContain('MCP endpoint');
    typeInto(field('system-base-url'), 'https://notes.acme.test/mcp');
    q('page-back')?.click();
    await settle();
    expect(url()).toBe('/c/c1/systems/new');
    await pick('GIT');
    expect(field('system-base-url')).toBeNull();
    expect(around('system-name')).toContain('You add its repositories one by one afterwards.');
  });

  it('shows a webhook’s secret once, and goes on only once it is copied', async () => {
    await open('?kind=WEBHOOK');
    typeInto(field('system-name'), 'Ops alerts');
    await openFold();
    typeInto(field('webhook-rate'), '9000');
    await openFold();
    await add();
    // The wrong field stands in the fold: it opens.
    expect(fold()).toBe('true');
    expect(around('webhook-rate')).toContain('A whole number from 1 to 6000.');
    expect(document.activeElement?.id).toBe('webhook-rate');
    http.expectNone(SYSTEMS);

    typeInto(field('webhook-rate'), '');
    await add();
    const req = sent();
    expect(req.request.body).toEqual({
      name: 'Ops alerts',
      kind: 'WEBHOOK',
      webhook: { scheme: 'STANDARD', mapping: {} },
    });
    req.flush(
      aWebhookSystem({
        id: 'sys-new',
        webhook: { ...aWebhookSystem().webhook!, scheme: 'STANDARD', secret: 'whsec_c2VjcmV0' },
      }),
    );
    await settle();
    expect(words(q('page-title'))).toBe('Ops alerts is added');
    expect(words(q('webhook-secret'))).toBe('whsec_c2VjcmV0');
    const done = q('webhook-secret-done') as HTMLButtonElement;
    expect(done.disabled).toBe(true);
    field('webhook-secret-copied')!.click();
    await settle();
    expect(done.disabled).toBe(false);
    done.click();
    await settle();
    expect(url()).toBe('/c/c1/systems/sys-new');
  });

  it('fills a sender in that signs its own way (ADR-0136)', async () => {
    await open('?kind=WEBHOOK');
    await choose('webhook-sender', 'Linear');
    expect(field('system-name')!.value).toBe('Linear');
    expect(el().querySelector<HTMLSelectElement>('#webhook-scheme')!.value).toBe('BODY_SIGNATURE');
    await openFold();
    expect(field('webhook-signature-header')!.value).toBe('Linear-Signature');
    typeInto(field('webhook-signature-timestamp'), 'webhookTimestamp');
    await add();
    expect(around('webhook-signature-timestamp')).toContain(
      'A JSON Pointer such as /webhookTimestamp.',
    );
    typeInto(field('webhook-signature-timestamp'), '/webhookTimestamp');
    await add();
    const signature = {
      header: 'Linear-Signature',
      encoding: 'HEX' as const,
      prefix: null,
      deliveryIdHeader: 'Linear-Delivery',
      timestamp: '/webhookTimestamp',
    };
    const req = sent();
    expect(req.request.body.webhook).toEqual({ scheme: 'BODY_SIGNATURE', mapping: {}, signature });
    req.flush(
      aWebhookSystem({
        name: 'Linear',
        webhook: {
          ...aWebhookSystem().webhook!,
          scheme: 'BODY_SIGNATURE',
          signature,
          secret: 'whsec_c2VjcmV0',
        },
      }),
    );
    await settle();
    expect(words(q('webhook-own-secret-hint'))).toContain('Does Linear make its own secret?');
  });

  it('asks the header of a sender that signs its own way and is not known', async () => {
    await open('?kind=WEBHOOK');
    typeInto(field('system-name'), 'Alerts');
    await choose('webhook-scheme', 'BODY_SIGNATURE');
    // The header is needed, so the fold it stands in opens with the choice.
    expect(fold()).toBe('true');
    await add();
    expect(around('webhook-signature-header')).toContain(
      'Enter the header the sender puts its signature in.',
    );
    http.expectNone(SYSTEMS);
  });

  it('adds an MCP server that needs no account, and says why one is refused (ADR-0134)', async () => {
    await open('?kind=MCP');
    typeInto(field('system-name'), 'Docs');
    typeInto(field('system-base-url'), 'https://docs.acme.test/mcp');
    // A header typed before is not sent, nor does a bad one block what no longer asks for it.
    await openFold();
    typeInto(field('system-auth-header'), 'Bad Header');
    field('system-no-account')!.click();
    await settle();
    expect(field('system-auth-header')).toBeNull();
    await add();
    const refused = sent();
    expect(refused.request.body).toEqual({
      name: 'Docs',
      kind: 'MCP',
      baseUrl: 'https://docs.acme.test/mcp',
      accountsRequired: false,
    });
    refused.flush(
      problem(400, 'CREDENTIAL_REQUIRED', 'Docs asks for a token: it answered 401 to initialize'),
      { status: 400, statusText: 'Bad Request' },
    );
    await settle();
    expect(words(q('system-form-error'))).toBe(
      'Docs asks for a token: it answered 401 to initialize. Turn “Needs no account” off to use accounts with it.',
    );
  });

  it('asks a Teams tenant and app, and checks them', async () => {
    await open('?kind=TEAMS');
    await add();
    expect(around('system-tenant-id')).toContain('Enter the tenant ID.');
    expect(around('system-app-id')).toContain('Enter the Microsoft App ID.');
    expect(document.activeElement?.id).toBe('system-tenant-id');
    http.expectNone(SYSTEMS);
  });

  it('asks how often a tracker is checked in the fold, and a feed at once', async () => {
    await open('?kind=GITHUB');
    expect(words(q('more-settings'))).toContain('Security level, how often it is checked');
    await openFold();
    const every = el().querySelector<HTMLSelectElement>('#system-poll-interval')!;
    expect(every.value).toBe('60');
    typeInto(field('system-base-url'), 'https://api.github.com');
    await choose('system-poll-interval', '300');
    await add();
    const req = sent();
    expect(req.request.body.pollIntervalSeconds).toBe(300);
    req.flush(
      {
        ...problem(400, 'VALIDATION_FAILED'),
        errors: [{ field: 'pollIntervalSeconds', message: 'must be between 30 and 3600' }],
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await settle();
    expect(around('system-poll-interval')).toContain('must be between 30 and 3600');
  });

  it('adds a feed with its URL as typed', async () => {
    await open('?kind=FEED');
    expect(words(q('more-settings'))).not.toContain('how often');
    typeInto(field('system-name'), 'CVEs');
    typeInto(field('system-base-url'), 'https://cve.example.test/feed.xml?lang=en');
    await choose('system-poll-interval', '900');
    await add();
    const req = sent();
    expect(req.request.body).toEqual({
      name: 'CVEs',
      kind: 'FEED',
      baseUrl: 'https://cve.example.test/feed.xml?lang=en',
      pollIntervalSeconds: 900,
    });
    req.flush(aFeedSystem({ id: 'sys-new' }));
    await settle();
    expect(url()).toBe('/c/c1/systems/sys-new');
  });

  it.each([
    ['DUPLICATE_SYSTEM_NAME', 'system-name', 'A system with this name already exists.'],
    [
      'INVALID_BASE_URL',
      'system-base-url',
      'Tinfirm may not connect to this address. Private addresses are refused.',
    ],
  ])('puts %s on its field', async (code, id, message) => {
    await open('?kind=GITHUB');
    typeInto(field('system-base-url'), 'https://api.github.com');
    await add();
    const status = code === 'INVALID_BASE_URL' ? 400 : 409;
    sent().flush(problem(status, code, 'Private addresses are refused'), {
      status,
      statusText: 'Error',
    });
    await settle();
    expect(around(id)).toContain(message);
    expect(document.activeElement?.id).toBe(id);
    expect(q('system-form-error')).toBeNull();
  });

  it('keeps a refusal without a field in the alert', async () => {
    await open('?kind=GIT');
    typeInto(field('system-name'), 'Internal git');
    await add();
    sent().flush(problem(403, 'FORBIDDEN'), { status: 403, statusText: 'Forbidden' });
    await settle();
    expect(words(q('system-form-error'))).toBe(
      'Only owners and admins can register or change the company’s systems.',
    );
  });

  it('adds an MCP server through a network the deployment declares (ADR-0122)', async () => {
    await open('?kind=MCP');
    http.expectOne(NETWORKS).flush({
      items: [{ key: 'office', name: 'Office (OpenVPN)', allowHttp: false }],
    });
    await settle();
    await openFold();
    const select = el().querySelector<HTMLSelectElement>('select#system-network')!;
    expect(select.value).toBe('');
    expect(Array.from(select.options).map((o) => o.textContent?.trim())).toEqual([
      'Directly, without a network',
      'Office (OpenVPN)',
    ]);
    expect(around('system-network')).toContain('reaches the address itself');
    typeInto(field('system-name'), 'Wiki');
    typeInto(field('system-base-url'), 'https://wiki.office.internal/mcp');
    await choose('system-network', 'office');
    expect(around('system-network')).toContain('Through Office (OpenVPN)');
    expect(around('system-network')).toContain('An https address only.');
    await add();
    const req = sent();
    expect(req.request.body).toMatchObject({ kind: 'MCP', network: 'office' });
    req.flush({ ...NOTES, id: 'sys-wiki' });
    await settle();
  });

  it('shows no network where the deployment declares none, or for another kind', async () => {
    await open('?kind=MCP');
    http.expectOne(NETWORKS).flush({ items: [] });
    await settle();
    await openFold();
    expect(field('system-network')).toBeNull();
    q('page-back')?.click();
    await settle();
    await pick('GITHUB');
    http.expectNone(NETWORKS);
  });
});
