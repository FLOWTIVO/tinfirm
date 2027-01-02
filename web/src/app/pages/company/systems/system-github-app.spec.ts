import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { GitHubApp } from '../../../api/generated/models';
import { aSystem, IDS } from '../../../testing/fixtures';
import { problem, provideTestHttp, settle, typeInto } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { hostsLine, permissionLine, SystemGitHubApp } from './system-github-app';

const APP: GitHubApp = {
  systemId: IDS.github,
  appId: 424242,
  name: 'Acme Tinfirm',
  setAt: '2026-11-19T10:00:00Z',
  hostsConnected: 3,
  hostsWithoutAppTokens: 1,
  permissions: [
    { name: 'Contents', access: 'WRITE' },
    { name: 'Metadata', access: 'READ' },
    { name: 'Workflows', access: 'NEVER' },
  ],
};
const URL = `/api/companies/c1/systems/${IDS.github}/github-app`;

describe('the GitHub App’s words (ADR-0116)', () => {
  it('says what to give the App, and never Workflows', () => {
    expect(permissionLine(APP)).toBe(
      'Give it Contents (read and write), Metadata (read); never Workflows.',
    );
  });

  it('counts the connected hosts that cannot renew its tokens', () => {
    expect(hostsLine(APP)).toContain('1 of the 3 connected runner hosts cannot renew');
    expect(hostsLine({ ...APP, hostsWithoutAppTokens: 0 })).toBeNull();
  });
});

describe('SystemGitHubApp', () => {
  let fixture: ComponentFixture<SystemGitHubApp>;
  let http: HttpTestingController;

  async function create(set: boolean, canManage = true): Promise<void> {
    TestBed.configureTestingModule({ providers: [...provideTestHttp()] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SystemGitHubApp);
    fixture.componentRef.setInput('companyId', 'c1');
    fixture.componentRef.setInput('system', aSystem({ githubApp: set }));
    fixture.componentRef.setInput('canManage', canManage);
    await settle();
    if (set && canManage) {
      http.expectOne(URL).flush(APP);
      await settle();
      await installations();
    }
  }

  async function installations(): Promise<void> {
    http.expectOne(`${URL}/installations`).flush({
      items: [
        { id: 7, accountLogin: 'acme', repositorySelection: 'selected', credentialName: null },
      ],
    });
    await settle();
  }

  const row = () =>
    fixture.nativeElement.querySelector('[data-testid=system-github-app]') as HTMLElement;
  const q = <T extends HTMLElement = HTMLElement>(testId: string) =>
    document.querySelector<T>(`[data-testid="${testId}"]`);

  async function open(): Promise<void> {
    row().querySelector('button')!.click();
    await settle();
  }

  afterEach(() => {
    http.verify();
    document.querySelector('.cdk-overlay-container')?.replaceChildren();
  });

  it('says in its line that there is none, and sets one up', async () => {
    await create(false);
    expect(words(row())).toContain('Not set up: runs use the accounts’ own tokens');
    await open();
    q('github-app-save')!.click();
    await settle();
    expect(words(q('github-app-error'))).toBe('Give the App’s id and its private key.');

    typeInto(q('github-app-id'), ' 424242 ');
    typeInto(q('github-app-key'), 'the-key');
    q('github-app-save')!.click();
    await settle();
    const req = http.expectOne((r) => r.url === URL && r.method === 'PUT');
    expect(req.request.body).toEqual({ appId: 424242, privateKey: 'the-key' });
    req.flush(APP);
    await settle();
    await installations();
    expect(words(row())).toContain('Acme Tinfirm, installed on 1 account');
  });

  it('shows the App, where it is installed and the hosts that cannot renew its tokens', async () => {
    await create(true);
    expect(words(row())).toContain('1 host cannot renew its tokens');
    await open();
    expect(words(q('github-app-state'))).toContain('Acme Tinfirm 424242');
    expect(words(q('github-app-installations'))).toContain('acme, selected repositories');
    expect(words(q('github-app-permissions'))).toContain('never Workflows');
    expect(words(q('github-app-hosts'))).toContain('1 of the 3 connected runner hosts');
    // The key is write-only: nothing of it comes back.
    expect(q<HTMLTextAreaElement>('github-app-key')!.value).toBe('');
    expect(words(q('github-app-save'))).toBe('Replace the key');
  });

  it('removes it after a confirmation, and keeps it when the server refuses', async () => {
    await create(true);
    await open();
    q('github-app-remove')!.click();
    await settle();
    q('confirm-remove-github-app')!.click();
    await settle();
    http
      .expectOne((r) => r.url === URL && r.method === 'DELETE')
      .flush(problem(403, 'FORBIDDEN'), { status: 403, statusText: 'Forbidden' });
    await settle();
    expect(document.body.textContent).toContain('Only owners and admins can change');

    q('confirm-remove-github-app')!.click();
    await settle();
    http.expectOne((r) => r.url === URL && r.method === 'DELETE').flush(null);
    await settle();
    expect(words(row())).toContain('Not set up');
  });

  it('reads nothing for whoever does not manage the system', async () => {
    await create(true, false);
    expect(row().querySelector('button')).toBeNull();
  });
});
