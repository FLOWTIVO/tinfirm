import { HttpErrorResponse, type HttpRequest } from '@angular/common/http';
import { HttpTestingController } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type {
  ExternalSystem,
  MemberAccountCount,
  SystemCredential,
} from '../../../api/generated/models';
import { BrowserNavigation } from '../../../core/browser-navigation';
import {
  aCredentialGrant,
  aCredentialLending,
  aJiraSystem,
  aMemberAccountCount,
  aServiceIdentity,
  aSlackSystem,
  aSystem,
  aSystemCredential,
  aSystemCredentialList,
  AT,
  IDS,
} from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { formatShort } from '../../../shared/time';
import {
  checkMessages,
  credentialProblem,
  credentialState,
  lentLine,
  memberAccountsLine,
  triggersFollowing,
  triggersPausing,
} from './credential-labels';
import { borrowedElsewhere } from './credential-lend-dialog';
import { removalLines, withdrawalText } from './credential-panel';
import { SystemCredentials } from './system-credentials';

const API = '/api/companies/c1';
const GITHUB = `${API}/systems/${IDS.github}`;

/** A second credential of GitHub: a sign-in the system refused, lent to nobody. */
const CI_BOT = aSystemCredential({
  id: 'cred-ci',
  name: 'CI bot',
  kind: 'OAUTH',
  status: 'RECONNECT',
  login: 'acme-ci',
  lastError: 'The grant expired',
  connectedByName: 'Adam Admin',
  lastUsedAt: null,
  grants: [],
  serviceAccounts: [],
});

/** An installation of GitHub's App that GitHub refused at a mint, lent as svc-reader is. */
const ACME_APP = aSystemCredential({
  id: 'cred-app',
  name: 'Acme App',
  kind: 'APP',
  status: 'RECONNECT',
  login: 'acme',
  lastError:
    'GitHub refused to mint a token of the installation: GitHub answered 401: Bad credentials',
});

describe('the words of an account', () => {
  it.each`
    case                    | credential                                                    | label                  | tone
    ${'working'}            | ${aSystemCredential()}                                        | ${'Working'}           | ${'success'}
    ${'a refused sign-in'}  | ${CI_BOT}                                                     | ${'Sign in again'}     | ${'human'}
    ${'a refused token'}    | ${aSystemCredential({ status: 'RECONNECT' })}                 | ${'Store a new token'} | ${'human'}
    ${'a refused App'}      | ${ACME_APP}                                                   | ${'Check again'}       | ${'human'}
    ${'broken'}             | ${aSystemCredential({ status: 'ERROR' })}                     | ${'Not working'}       | ${'destructive'}
    ${'disabled, whatever'} | ${aSystemCredential({ status: 'RECONNECT', enabled: false })} | ${'Disabled'}          | ${'neutral'}
  `('a credential $case reads “$label”', ({ credential, label, tone }) => {
    expect(credentialState(credential)).toEqual({ label, tone });
  });

  it('says what removing one does: its grants, its lendings with their triggers, then its secret', () => {
    expect(removalLines(aSystemCredential(), 'GitHub')).toEqual([
      'Analysts no longer acts with it: its grant goes first.',
      'svc-reader no longer borrows it: 2 triggers of svc-reader act with it and pause until their authors name another.',
      'Its token is deleted from the vault, and its sign-in revoked at GitHub where it offers that. Conversations that act with it stop at their next use of it.',
    ]);
    expect(removalLines(CI_BOT, 'GitHub')).toHaveLength(1);
    // Each service account's triggers by how many; one that none acts through pauses nothing.
    const lent = (name: string, triggers: number) =>
      aCredentialLending({ serviceIdentityId: `p-${name}`, name, triggers });
    expect(
      removalLines(
        aSystemCredential({
          grants: [],
          serviceAccounts: [lent('svc-reader', 1), lent('svc-ops', 0), lent('svc-dev', 3)],
        }),
        'GitHub',
      )[0],
    ).toBe(
      'svc-reader, svc-ops and svc-dev no longer borrow it: 1 trigger of svc-reader and 3 triggers of svc-dev act with it and pause until their authors name another.',
    );
    expect(
      removalLines(
        aSystemCredential({ grants: [], serviceAccounts: [lent('svc-ops', 0)] }),
        'GitHub',
      )[0],
    ).toBe('svc-ops no longer borrows it; no trigger acts with it.');
  });

  it('says what withdrawing one pauses, by how many triggers act with it', () => {
    expect(withdrawalText(aCredentialLending(), 'GitHub')).toBe(
      'svc-reader borrows no account on GitHub then. 2 triggers of svc-reader act with it and pause until their authors name another.',
    );
    expect(withdrawalText(aCredentialLending({ triggers: 1 }), 'GitHub')).toBe(
      'svc-reader borrows no account on GitHub then. 1 trigger of svc-reader acts with it and pauses until its author names another.',
    );
    expect(withdrawalText(aCredentialLending({ triggers: 0 }), 'GitHub')).toBe(
      'svc-reader borrows no account on GitHub then. No trigger of svc-reader acts with it.',
    );
    expect(triggersPausing(aCredentialLending({ triggers: 0 }))).toBeNull();
    expect(triggersFollowing(aCredentialLending(), 'CI bot')).toBe(
      '2 triggers of svc-reader act with it and switch to CI bot; their authors are told',
    );
    expect(triggersFollowing(aCredentialLending({ triggers: 1 }), 'CI bot')).toBe(
      '1 trigger of svc-reader acts with it and switches to CI bot; its author is told',
    );
    expect(triggersFollowing(aCredentialLending({ triggers: 0 }), 'CI bot')).toBeNull();
  });

  it.each`
    count                  | name                                         | value
    ${{ ok: 0, notOk: 0 }} | ${'Nobody uses an account of their own yet'} | ${'Each person connects one under their name, Accounts'}
    ${{ ok: 1, notOk: 0 }} | ${'1 person uses an account of their own'}   | ${'See who under People'}
    ${{ ok: 2, notOk: 1 }} | ${'3 people use an account of their own'}    | ${'1 needs to sign in again. See who under People'}
    ${{ ok: 0, notOk: 2 }} | ${'2 people use an account of their own'}    | ${'2 need to sign in again. See who under People'}
  `('counts the members’ own accounts: $name', ({ count, name, value }) => {
    expect(memberAccountsLine(count as MemberAccountCount)).toEqual({ name, value });
  });

  it('says whom one is lent to, with the triggers that act with it', () => {
    expect(lentLine(aSystemCredential())).toBe('Lent to svc-reader and Analysts, 2 triggers');
    expect(lentLine(CI_BOT)).toBe('Lent to nobody yet');
    expect(lentLine(aSystemCredential({ bot: true }))).toBe('The chat’s bot');
    const grants = ['A', 'B', 'C', 'D'].map((groupName) => aCredentialGrant({ groupName }));
    expect(lentLine(aSystemCredential({ serviceAccounts: [], grants }))).toBe(
      'Lent to A, B and 2 more',
    );
  });

  it('finds what a service account borrows on the system now, other than this one', () => {
    const credentials = [aSystemCredential(), CI_BOT];
    expect(borrowedElsewhere(credentials, CI_BOT.id, IDS.svcReader)?.name).toBe('svc-reader');
    expect(borrowedElsewhere(credentials, IDS.readerGithubAccount, IDS.svcReader)).toBeNull();
    expect(borrowedElsewhere(credentials, CI_BOT.id, 'p-svc-ops')).toBeNull();
  });

  it('says a member’s user taken for the company’s without naming them, and a refused token', () => {
    const inUse = (details: Record<string, unknown>) =>
      new HttpErrorResponse({
        status: 409,
        error: { ...problem(409, 'IDENTITY_IN_USE'), details },
      });
    expect(credentialProblem(inUse({ holder: 'MEMBER' }), 'GitHub')).toBe(
      'This GitHub user is a member’s own account. Use a user of the company’s own, such as a machine user.',
    );
    expect(
      credentialProblem(inUse({ holder: 'CREDENTIAL', credentialName: 'CI bot' }), 'GitHub'),
    ).toBe('This GitHub user is already the company’s account “CI bot”.');
    const refused = new HttpErrorResponse({
      status: 400,
      error: problem(400, 'ACCOUNT_REFUSED', 'GitHub answered 401'),
    });
    expect(credentialProblem(refused, 'GitHub')).toBe('GitHub answered 401.');
  });

  it('says why an installation does not work yet in GitHub’s own words', () => {
    const failed = (status: number, code: string, detail?: string) =>
      new HttpErrorResponse({ status, error: problem(status, code, detail) });
    expect(
      checkMessages(failed(400, 'GITHUB_APP_REFUSED', 'GitHub answered 401: Bad credentials'))[
        'GITHUB_APP_REFUSED'
      ],
    ).toBe('GitHub answered 401: Bad credentials.');
    // Without a reason, and for any other problem, the codes' own words.
    expect(checkMessages(failed(400, 'GITHUB_APP_REFUSED'))['GITHUB_APP_REFUSED']).toBeUndefined();
    expect(
      checkMessages(failed(502, 'GITHUB_UNREACHABLE', 'GitHub answered 503'))['GITHUB_APP_REFUSED'],
    ).toBeUndefined();
  });
});

/** The system the next host opens with, so that it reads only that one's credentials. */
let opening: ExternalSystem = aSystem();

@Component({
  selector: 'app-host',
  imports: [SystemCredentials],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<app-system-credentials
    companyId="c1"
    [system]="system()"
    (credentials)="read.set($event)"
  />`,
})
class Host {
  readonly system = signal<ExternalSystem>(opening);
  readonly read = signal<readonly SystemCredential[] | null>(null);
}

describe('SystemCredentials', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let host: Host;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  const navigation = { assign: vi.fn() };

  async function open(
    credentials: SystemCredential[] = [aSystemCredential(), CI_BOT],
    system: ExternalSystem = aSystem(),
    query = '',
    memberAccounts: MemberAccountCount = aMemberAccountCount(),
  ) {
    navigation.assign.mockReset();
    opening = system;
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'c/:companyId/systems/:systemId', component: Host }]),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        notifier.provider,
        { provide: BrowserNavigation, useValue: navigation },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    host = await harness.navigateByUrl(`/c/c1/systems/${system.id}${query}`, Host);
    harness.detectChanges();
    await settle();
    http
      .expectOne(`${API}/systems/${system.id}/credentials`)
      .flush(aSystemCredentialList(credentials, memberAccounts));
    await settle();
    harness.detectChanges();
  }

  /** Answers the credentials read again after a change. */
  async function reread(credentials: SystemCredential[], system: ExternalSystem = aSystem()) {
    await settle();
    http
      .expectOne(`${API}/systems/${system.id}/credentials`)
      .flush(aSystemCredentialList(credentials));
    await settle();
    harness.detectChanges();
  }

  const el = () => harness.routeNativeElement as HTMLElement;
  const row = (id: string) => el().querySelector<HTMLElement>(`[data-credential="${id}"]`)!;
  const inRow = (id: string, testId: string) =>
    row(id).querySelector<HTMLElement>(`[data-testid=${testId}]`);
  const overlay = () => document.querySelector('.cdk-overlay-container') as HTMLElement;
  const inOverlay = <T extends HTMLElement = HTMLElement>(selector: string) =>
    overlay()?.querySelector<T>(selector) ?? null;
  const q = (testId: string) => inOverlay(`[data-testid="${testId}"]`);
  const around = (id: string) => words(inOverlay(`#${id}`)?.closest('app-field'));
  const pick = async (id: string, value: string) => {
    const select = inOverlay<HTMLSelectElement>(`select[id="${id}"]`)!;
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await settle();
  };

  /** Opens an account of the list. */
  async function show(id: string): Promise<void> {
    row(id).querySelector('button')!.click();
    await settle();
  }

  async function press(testId: string): Promise<void> {
    q(testId)!.click();
    await settle();
  }

  /** What the page's button does. */
  async function openAdd(): Promise<void> {
    component().openAdd();
    await settle();
  }

  const component = () =>
    harness.routeDebugElement!.query(By.directive(SystemCredentials))
      .componentInstance as SystemCredentials;

  async function save(form = 'credential-form'): Promise<void> {
    submitForm(inOverlay(`#${form}`));
    await settle();
  }

  afterEach(() => {
    http.verify();
    overlay()?.replaceChildren();
  });

  const READER = IDS.readerGithubAccount;

  it('lists the accounts, what needs the reader first, each with whom it is lent to', async () => {
    await open();
    expect([...el().querySelectorAll('app-row-group h2')].map((h) => words(h))).toEqual([
      'Needs you',
      'Of the company',
      'Of its members',
    ]);
    const needs = el().querySelector('[data-testid=credentials-need-you]')!;
    expect(needs.contains(row(CI_BOT.id))).toBe(true);
    expect(inRow(CI_BOT.id, 'credential-state')?.getAttribute('data-tone')).toBe('human');
    expect(words(row(CI_BOT.id))).toContain('Sign in again');
    expect(words(inRow(CI_BOT.id, 'credential-lent'))).toBe('Lent to nobody yet');
    expect(words(inRow(READER, 'credential-state'))).toBe('Working');
    expect(words(inRow(READER, 'credential-lent'))).toBe(
      'Lent to svc-reader and Analysts, 2 triggers',
    );
    // The page learns them, for the tools' and the test's choice.
    expect(host.read()?.map((c) => c.id)).toEqual([READER, CI_BOT.id]);
    // The members' own accounts here, counted, with the way to whose they are.
    const members = el().querySelector('[data-testid=credentials-member-count]');
    expect(words(members)).toContain('3 people use an account of their own');
    expect(members?.getAttribute('href')).toBe('/c/c1/members');
  });

  it('opens one: who it is, who connected it, and what it is lent to since when', async () => {
    await open();
    await show(READER);
    const dialog = words(q('account-dialog'));
    expect(words(q('credential-login'))).toBe('svc-reader');
    expect(dialog).toContain('by Olga Owner');
    const grant = q('credential-grant')!;
    expect(grant.getAttribute('data-group')).toBe('Analysts');
    expect(grant.querySelector('select')!.value).toBe('READ');
    const lending = q('credential-lending')!;
    expect(lending.querySelector('a')?.getAttribute('href')).toBe(
      `/c/c1/service-identities/${IDS.svcReader}`,
    );
    expect(lending.querySelector('select')!.value).toBe('WRITE');
    const since = formatShort(new Date(AT.earlier));
    expect(words(grant.querySelector('[data-testid=grant-since]'))).toBe(`Group, since ${since}`);
    expect(words(lending.querySelector('[data-testid=lending-since]'))).toBe(
      `Service account, 2 triggers, since ${since}`,
    );
  });

  it('names the triggers anyone may start that act with an account through its lendings (D2)', async () => {
    await open([
      aSystemCredential({
        openTriggers: [
          {
            id: 't-mentioned',
            name: 'Mentioned',
            source: 'TRACKER',
            serviceIdentityId: IDS.svcReader,
            serviceIdentityName: 'svc-reader',
          },
        ],
      }),
      aSystemCredential({ id: 'cred-other', name: 'Other' }),
    ]);
    await show(READER);
    const box = q('credential-open-triggers')!;
    expect(words(box)).toBe(
      'A trigger anyone may start acts with it Mentioned: anyone who may write to its issues starts it, through svc-reader',
    );
    expect(box.querySelector('a')?.getAttribute('href')).toBe('/c/c1/triggers/t-mentioned');
  });

  it('says no member connects their own account yet, with nothing to see under People', async () => {
    await open([aSystemCredential()], aSystem(), '', aMemberAccountCount({ ok: 0, notOk: 0 }));
    const members = el().querySelector('[data-testid=credentials-member-count]');
    expect(words(members)).toContain('Nobody uses an account of their own yet');
    expect(members?.getAttribute('href')).toBeNull();
  });

  it('opens the account a link names, once read: what it asks for at once', async () => {
    await open(undefined, aSystem(), `#credential-${CI_BOT.id}`);
    expect(words(q('credential-dialog'))).toContain('GitHub refused it: The grant expired.');
  });

  it('says there is none yet', async () => {
    await open([]);
    expect(words(el().querySelector('[data-testid=credentials-empty]'))).toContain(
      'The company has no account on GitHub yet. Add one, then lend it',
    );
  });

  it('adds an account by token: a taken name on its field, a refusal in the system’s words', async () => {
    await open([aSystemCredential()], aJiraSystem());
    await openAdd();
    // Jira Cloud has no app here: a token, or a service account's client credentials; a token first.
    expect(inOverlay<HTMLInputElement>('#credential-method-token')!.checked).toBe(true);
    expect(inOverlay('#credential-method-client')).not.toBeNull();
    expect(inOverlay('#credential-method-sign-in')).toBeNull();
    expect(around('credential-token')).toContain('The Atlassian account’s email and an API token');

    // Nothing goes without a name and a token.
    await save();
    expect(around('credential-name')).toContain('Name the account.');
    expect(around('credential-token')).toContain('Paste the token.');

    typeInto(inOverlay('#credential-name'), 'svc-reader');
    typeInto(inOverlay('#credential-token'), 'jira-token');
    await save();
    const taken = http.expectOne(`${API}/systems/${IDS.jira}/credentials`);
    expect(taken.request.method).toBe('POST');
    expect(taken.request.body).toEqual({ name: 'svc-reader', token: 'jira-token' });
    taken.flush(problem(409, 'DUPLICATE_CREDENTIAL_NAME'), { status: 409, statusText: 'Conflict' });
    await settle();
    expect(around('credential-name')).toContain('The system has an account of this name already.');

    typeInto(inOverlay('#credential-name'), 'Triage bot');
    await save();
    const post = (r: HttpRequest<unknown>) =>
      r.url === `${API}/systems/${IDS.jira}/credentials` && r.method === 'POST';
    http
      .expectOne(post)
      .flush(
        problem(
          400,
          'ACCOUNT_REFUSED',
          'The system refused the token: Jira answered 401 when asked whose the token is',
        ),
        { status: 400, statusText: 'Bad Request' },
      );
    await settle();
    expect(words(q('credential-error'))).toBe('Jira answered 401 when asked whose the token is.');
    expect(words(overlay())).not.toContain('jira-token');

    await save();
    const added = aSystemCredential({
      id: 'cred-triage',
      systemId: IDS.jira,
      name: 'Triage bot',
      login: 'triage',
      grants: [],
      serviceAccounts: [],
    });
    http.expectOne(post).flush(added);
    await reread([aSystemCredential(), added], aJiraSystem());
    expect(notify.success).toHaveBeenCalledWith(
      'Triage bot is added to Jira',
      'As triage. Lend it to a group or a service account next.',
    );
    // It opens, to be lent.
    await settle();
    expect(words(q('account-dialog'))).toContain('Triage bot');
    expect(words(q('credential-lent-none'))).toContain('Nobody yet, so nothing acts with it.');
  });

  it('adds a Jira Cloud service account by its client credentials, never showing the secret', async () => {
    await open([], aJiraSystem());
    await openAdd();
    inOverlay<HTMLInputElement>('#credential-method-client')!.click();
    await settle();
    expect(inOverlay('#credential-token')).toBeNull();
    expect(around('credential-client-secret')).toContain(
      'An Atlassian service account’s OAuth 2.0 credential',
    );

    // Nothing goes without a name, a client ID and a secret.
    await save();
    expect(around('credential-client-id')).toContain('Paste the client ID.');
    expect(around('credential-client-secret')).toContain('Paste the client secret.');

    typeInto(inOverlay('#credential-name'), 'Service account');
    typeInto(inOverlay('#credential-client-id'), ' test-client ');
    typeInto(inOverlay('#credential-client-secret'), 'test-client-secret');
    await save();
    const refused = http.expectOne(`${API}/systems/${IDS.jira}/credentials/client`);
    expect(refused.request.method).toBe('POST');
    expect(refused.request.body).toEqual({
      name: 'Service account',
      clientId: 'test-client',
      clientSecret: 'test-client-secret',
    });
    refused.flush(
      problem(
        400,
        'ACCOUNT_REFUSED',
        'The system refused the client credentials: The token endpoint answered 401 (access_denied)',
      ),
      { status: 400, statusText: 'Bad Request' },
    );
    await settle();
    expect(words(q('credential-error'))).toBe('The token endpoint answered 401 (access_denied).');
    expect(words(overlay())).not.toContain('test-client-secret');

    await save();
    const added = aSystemCredential({
      id: 'cred-service',
      systemId: IDS.jira,
      name: 'Service account',
      kind: 'CLIENT',
      login: 'Tinfirm service',
      grants: [],
      serviceAccounts: [],
    });
    http.expectOne(`${API}/systems/${IDS.jira}/credentials/client`).flush(added);
    await reread([added], aJiraSystem());
    await settle();
    expect(words(q('account-dialog'))).toContain('Tinfirm service, with client credentials');
  });

  it('stores new client credentials for a refused service account, keeping what it is lent to', async () => {
    const refused = aSystemCredential({
      id: 'cred-service',
      systemId: IDS.jira,
      name: 'Service account',
      kind: 'CLIENT',
      status: 'RECONNECT',
      grants: [],
      serviceAccounts: [],
    });
    await open([refused], aJiraSystem());
    expect(words(inRow(refused.id, 'credential-state'))).toBe('Store new client credentials');
    await show(refused.id);
    expect(words(q('credential-about'))).toContain(
      'Jira refused it. What it is lent to stays, and its triggers go on once it works.',
    );
    expect(inOverlay('#credential-name')).toBeNull();
    typeInto(inOverlay('#credential-client-id'), 'test-client');
    typeInto(inOverlay('#credential-client-secret'), 'test-client-secret-2');
    await save();
    const stored = http.expectOne(`${API}/systems/${IDS.jira}/credentials/${refused.id}/client`);
    expect(stored.request.method).toBe('PUT');
    expect(stored.request.body).toEqual({
      clientId: 'test-client',
      clientSecret: 'test-client-secret-2',
    });
    stored.flush({ ...refused, status: 'OK' });
    await reread([{ ...refused, status: 'OK' }], aJiraSystem());
    expect(inOverlay('#credential-form')).toBeNull();
    expect(notify.success).toHaveBeenCalledWith('Service account works again', 'As svc-reader.');
  });

  it('signs in with the system’s app for a new account, coming back to this page', async () => {
    await open([]);
    await openAdd();
    inOverlay<HTMLInputElement>('#credential-method-sign-in')!.click();
    await settle();
    expect(inOverlay('#credential-token')).toBeNull();
    typeInto(inOverlay('#credential-name'), 'Release bot');
    await save();
    const start = http.expectOne(`${GITHUB}/credentials/oauth`);
    expect(start.request.body).toEqual({
      name: 'Release bot',
      returnTo: `/c/c1/systems/${IDS.github}`,
    });
    start.flush({ authorizationUrl: 'https://github.test/login/oauth/authorize?state=s' });
    await settle();
    expect(navigation.assign).toHaveBeenCalledWith(
      'https://github.test/login/oauth/authorize?state=s',
    );
  });

  it('signs a refused account in again, or takes a token instead, or shows the rest about it', async () => {
    await open();
    await show(CI_BOT.id);
    expect(inOverlay('#credential-name')).toBeNull();
    expect(words(q('credential-save'))).toBe('Sign in with GitHub');
    await press('credential-token-instead');
    expect(inOverlay('#credential-token')).not.toBeNull();
    await press('credential-sign-in-instead');
    const start = http.expectOne(`${GITHUB}/credentials/${CI_BOT.id}/oauth`);
    expect(start.request.body).toEqual({ returnTo: `/c/c1/systems/${IDS.github}` });
    start.flush({ authorizationUrl: 'https://github.test/authorize' });
    await settle();
    expect(navigation.assign).toHaveBeenCalledWith('https://github.test/authorize');

    await press('credential-details');
    expect(words(q('credential-error'))).toContain('The grant expired');
    expect(words(q('credential-reconnect'))).toBe('Sign in again');
  });

  it('says what a sign-in came back with, once', async () => {
    await open([aSystemCredential()], aSystem(), '?account=name_taken');
    expect(words(el().querySelector('[data-testid=credential-sign-in-result]'))).toBe(
      'Another account of the system took this name in the meantime, so nothing was added. Add it again under another name.',
    );
    expect(TestBed.inject(Router).url).toBe(`/c/c1/systems/${IDS.github}`);
  });

  it('says a sign-in connected an account, which its read shows', async () => {
    await open([CI_BOT], aSystem(), `?account=connected&system=${IDS.github}`);
    expect(words(el().querySelector('[data-testid=credential-sign-in-result]'))).toBe(
      'The account is connected. Lend it to a group or a service account.',
    );
    expect(row(CI_BOT.id)).not.toBeNull();
  });

  const IDENTITIES = (r: HttpRequest<unknown>) => r.url === `${API}/service-identities`;

  it('lends an account to a group, offering only the groups it is not lent to', async () => {
    await open();
    await show(READER);
    await press('lend-credential');
    http.expectOne(IDENTITIES).flush({ items: [aServiceIdentity()] });
    inOverlay<HTMLInputElement>('#lend-to-group')!.click();
    await settle();
    http
      .expectOne((r) => r.url === `${API}/groups`)
      .flush({
        items: [
          { id: IDS.analysts, name: 'Analysts', memberCount: 2 },
          { id: 'g-ops', name: 'Ops', memberCount: 1 },
        ],
      });
    await settle();
    expect(
      Array.from(inOverlay('#lend-group')!.querySelectorAll('option')).map((o) => words(o)),
    ).toEqual(['Pick a group', 'Ops']);
    await save('lend-form');
    expect(around('lend-group')).toContain('Pick the group to lend it to.');

    await pick('lend-group', 'g-ops');
    await save('lend-form');
    const req = http.expectOne((r) => r.url === `${API}/grants` && r.method === 'POST');
    expect(req.request.body).toEqual({ credentialId: READER, groupId: 'g-ops', access: 'READ' });
    req.flush({
      id: 'grant-ops',
      credentialId: READER,
      systemId: IDS.github,
      systemName: 'GitHub',
      credentialName: 'svc-reader',
      groupId: 'g-ops',
      groupName: 'Ops',
      access: 'READ',
      createdAt: '2026-10-17T08:00:00Z',
      updatedAt: '2026-10-17T08:00:00Z',
    });
    await reread([
      aSystemCredential({
        grants: [aCredentialGrant(), aCredentialGrant({ id: 'grant-ops', groupName: 'Ops' })],
      }),
      CI_BOT,
    ]);
    expect(notify.success).toHaveBeenCalledWith('svc-reader is lent to Ops', 'Read-only');
    // Back on the account, which shows it.
    expect(overlay().querySelectorAll('[data-testid=credential-grant]')).toHaveLength(2);
  });

  it('lends an account to a service account, saying what it replaces there', async () => {
    await open();
    await show(CI_BOT.id);
    await press('credential-details');
    await press('lend-credential');
    http.expectOne(IDENTITIES).flush({
      items: [
        aServiceIdentity(),
        aServiceIdentity({ id: 'p-svc-ops', name: 'svc-ops', status: 'SUSPENDED' }),
      ],
    });
    await settle();
    expect(
      Array.from(inOverlay('#lend-service-account')!.querySelectorAll('option')).map((o) =>
        words(o),
      ),
    ).toEqual(['Pick a service account', 'svc-reader', 'svc-ops (suspended)']);
    // A service account's own account was always WRITE: the default.
    expect(inOverlay<HTMLInputElement>('#lend-access-WRITE')!.checked).toBe(true);

    await pick('lend-service-account', IDS.svcReader);
    // It borrows svc-reader on GitHub now, for 2 triggers: one per system, so this one replaces
    // it and they switch to it.
    expect(words(q('lend-replaces'))).toBe(
      'svc-reader borrows “svc-reader” on GitHub now. This one replaces it: 2 triggers of svc-reader act with it and switch to CI bot; their authors are told.',
    );
    await pick('lend-service-account', 'p-svc-ops');
    expect(q('lend-replaces')).toBeNull();

    await pick('lend-service-account', IDS.svcReader);
    await save('lend-form');
    const req = http.expectOne(
      `${GITHUB}/credentials/${CI_BOT.id}/service-accounts/${IDS.svcReader}`,
    );
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ access: 'WRITE' });
    req.flush({ ...CI_BOT, serviceAccounts: [aCredentialLending()] });
    await reread([
      aSystemCredential({ serviceAccounts: [] }),
      { ...CI_BOT, serviceAccounts: [aCredentialLending()] },
    ]);
    expect(notify.success).toHaveBeenCalledWith('svc-reader borrows CI bot now', 'Read and write');
  });

  it('says a replaced account that no trigger acts with pauses nothing', async () => {
    const other = aSystemCredential({ id: 'cred-2', name: 'Other', serviceAccounts: [] });
    await open([
      aSystemCredential({ serviceAccounts: [aCredentialLending({ triggers: 0 })] }),
      other,
    ]);
    await show(other.id);
    await press('lend-credential');
    http.expectOne(IDENTITIES).flush({ items: [aServiceIdentity()] });
    await settle();
    await pick('lend-service-account', IDS.svcReader);
    expect(words(q('lend-replaces'))).toBe(
      'svc-reader borrows “svc-reader” on GitHub now. This one replaces it; no trigger acts with it.',
    );
  });

  it('changes a grant’s access in place, and withdraws a lending after saying what pauses', async () => {
    await open();
    await show(READER);
    // Each choice says whose it is, to a reader of the screen too.
    const named = (id: string) => words(inOverlay(`label[for="${id}"]`));
    expect(named(`grant-access-${IDS.analystsGrant}`)).toBe('What Analysts may do with svc-reader');
    expect(named(`lending-access-${READER}:${IDS.svcReader}`)).toBe(
      'What svc-reader may do with svc-reader',
    );
    await pick(`grant-access-${IDS.analystsGrant}`, 'WRITE');
    const change = http.expectOne(`${API}/grants/${IDS.analystsGrant}`);
    expect(change.request.method).toBe('PATCH');
    expect(change.request.body).toEqual({ access: 'WRITE' });
    change.flush({});
    await reread([aSystemCredential({ grants: [aCredentialGrant({ access: 'WRITE' })] }), CI_BOT]);
    expect(notify.success).toHaveBeenCalledWith(
      'Analysts now has read and write access to svc-reader',
      'It applies at the account’s next use.',
    );

    inOverlay('button[aria-label="Withdraw svc-reader from svc-reader"]')!.click();
    await settle();
    expect(words(q('withdraw-effects'))).toBe(
      'svc-reader borrows no account on GitHub then. 2 triggers of svc-reader act with it and pause until their authors name another.',
    );
    await press('confirm-withdraw');
    http
      .expectOne(
        (r) =>
          r.url === `${GITHUB}/credentials/${READER}/service-accounts/${IDS.svcReader}` &&
          r.method === 'DELETE',
      )
      .flush(null);
    await reread([aSystemCredential({ serviceAccounts: [] }), CI_BOT]);
    expect(notify.success).toHaveBeenCalledWith('svc-reader is withdrawn from svc-reader');
  });

  it('sets a refused change of access back', async () => {
    await open();
    await show(READER);
    const id = `lending-access-${READER}:${IDS.svcReader}`;
    await pick(id, 'READ');
    http
      .expectOne(`${GITHUB}/credentials/${READER}/service-accounts/${IDS.svcReader}`)
      .flush(problem(403, 'FORBIDDEN'), { status: 403, statusText: 'Forbidden' });
    await settle();
    expect(notify.error).toHaveBeenCalled();
    expect(inOverlay<HTMLSelectElement>(`select[id="${id}"]`)!.value).toBe('WRITE');
  });

  it('has GitHub asked again for an installation it refused, which then works as it was lent', async () => {
    await open([ACME_APP, CI_BOT]);
    expect(words(inRow(ACME_APP.id, 'credential-state'))).toBe('Check again');
    await show(ACME_APP.id);
    // It takes no token or sign-in: the one thing to do is to have GitHub asked again.
    expect(q('credential-reconnect')).toBeNull();

    // While GitHub refuses: its own answer, and the account stays as it is.
    const check = { method: 'POST', url: `${GITHUB}/credentials/${ACME_APP.id}/app` };
    await press('credential-check');
    http
      .expectOne(check)
      .flush(problem(400, 'GITHUB_APP_REFUSED', 'GitHub answered 401: Bad credentials'), {
        status: 400,
        statusText: 'Bad Request',
      });
    await settle();
    expect(notify.error).toHaveBeenCalledWith(
      'Acme App does not work yet',
      expect.anything(),
      expect.objectContaining({ GITHUB_APP_REFUSED: 'GitHub answered 401: Bad credentials.' }),
    );
    expect(words(q('credential-state'))).toBe('Check again');

    // Once GitHub mints for it again, it works, with the grant and the lending it had.
    await press('credential-check');
    const works = aSystemCredential({ ...ACME_APP, status: 'OK', lastError: null });
    const asked = http.expectOne(check);
    expect(asked.request.body).toBeNull();
    asked.flush(works);
    await reread([works, CI_BOT]);
    expect(notify.success).toHaveBeenCalledWith('Acme App works again', 'As acme.');
    expect(words(q('credential-state'))).toBe('Working');
    expect(q('credential-grant')?.getAttribute('data-group')).toBe('Analysts');
    expect(q('credential-lending')).not.toBeNull();
  });

  it('checks none while the system is paused', async () => {
    await open([ACME_APP], aSystem({ paused: true }));
    await show(ACME_APP.id);
    expect(q('credential-check')?.hasAttribute('disabled')).toBe(true);
  });

  it('renames, disables and removes an account', async () => {
    await open();
    await show(READER);
    await press('credential-rename');
    typeInto(inOverlay('#rename-credential-name'), 'Reader');
    await save('rename-credential-form');
    const rename = http.expectOne(`${GITHUB}/credentials/${READER}`);
    expect(rename.request.body).toEqual({ name: 'Reader' });
    rename.flush(aSystemCredential({ name: 'Reader' }));
    await reread([aSystemCredential({ name: 'Reader' }), CI_BOT]);

    await press('credential-toggle');
    const disable = http.expectOne(`${GITHUB}/credentials/${READER}`);
    expect(disable.request.method).toBe('PATCH');
    expect(disable.request.body).toEqual({ enabled: false });
    disable.flush(aSystemCredential({ enabled: false }));
    await reread([aSystemCredential({ enabled: false }), CI_BOT]);
    expect(words(q('credential-state'))).toBe('Disabled');
    expect(words(q('credential-toggle'))).toBe('Enable');

    await press('credential-remove');
    expect(words(q('remove-credential-effects'))).toContain(
      'Analysts no longer acts with it: its grant goes first.',
    );
    await press('confirm-remove-credential');
    http
      .expectOne((r) => r.url === `${GITHUB}/credentials/${READER}` && r.method === 'DELETE')
      .flush(null);
    await reread([CI_BOT]);
    expect(row(READER)).toBeNull();
    expect(notify.success).toHaveBeenCalledWith('svc-reader is removed');
  });

  it('shows a chat system’s bot, marked, with nothing to change here', async () => {
    const slack = aSlackSystem();
    const bot = aSystemCredential({
      id: IDS.slackBotAccount,
      systemId: slack.id,
      name: 'Bot',
      login: 'U07BOT001',
      bot: true,
      grants: [],
      serviceAccounts: [
        aCredentialLending({ serviceIdentityId: IDS.svcSlackBot, name: 'svc-slack-bot' }),
      ],
    });
    await open([bot], slack);
    expect(words(inRow(bot.id, 'credential-lent'))).toBe('The chat’s bot');
    await show(bot.id);
    for (const change of ['lend-credential', 'credential-toggle', 'credential-remove']) {
      expect(q(change)).toBeNull();
    }
    expect(words(q('credential-bot-note'))).toContain('Borrowed by svc-slack-bot.');
    expect(q('credential-bot-link')?.getAttribute('href')).toBe(
      `/c/c1/systems/${slack.id}?tab=setup`,
    );
  });
});
