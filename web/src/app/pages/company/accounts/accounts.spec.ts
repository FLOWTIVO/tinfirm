import type { HttpTestingController as Http, TestRequest } from '@angular/common/http/testing';
import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ModelAccessView, MyAccount, Role, RunnerHost } from '../../../api/generated/models';
import { BrowserNavigation } from '../../../core/browser-navigation';
import {
  aChatAccount,
  aGrantChoice,
  aModelAccess,
  aMyAccount,
  anAccount,
  anAgent,
  aPersonalMcpServer,
  aPersonalRunnerHost,
  aRunnerHost,
  aSubscription,
  aSystemRef,
  IDS,
} from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  fakeScreen,
  provideTestHttp,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { Accounts } from './accounts';

@Component({ selector: 'app-system-stub', template: '<h1>System</h1>' })
class SystemStub {}

const C = '/api/companies/c1';
const ACCOUNTS = `GET ${C}/me/accounts`;
const TOKEN = 'tfr_0123456789abcdefghijklmnopqrstuvwxyzABCDEFG'; // gitleaks:allow (test fixture)

const JIRA = aSystemRef({ id: IDS.jira, name: 'Jira', handle: 'jira', kind: 'JIRA_DC' });
const CRM = aSystemRef({ id: IDS.crm, name: 'My CRM', handle: 'crm', kind: 'MCP', personal: true });
const crm = (overrides: Partial<MyAccount> = {}) =>
  aMyAccount({
    system: CRM,
    account: anAccount({ systemId: IDS.crm, kind: 'TOKEN', login: null }),
    oauthAvailable: false,
    ...overrides,
  });
const jiraThroughAnalysts = aMyAccount({
  system: JIRA,
  account: null,
  binding: 'GRANTED',
  grants: [aGrantChoice()],
  oauthAvailable: false,
});
const brokenGithub = aMyAccount({
  account: anAccount({ status: 'RECONNECT', lastError: 'Bad credentials' }),
  binding: 'RECONNECT_YOURS',
});

/** Alice: her own GitHub account, Jira through Analysts, and her own MCP server. */
const ALICE: readonly MyAccount[] = [aMyAccount(), jiraThroughAnalysts, crm()];

interface Options {
  readonly items?: readonly MyAccount[];
  readonly access?: ModelAccessView;
  readonly hosts?: readonly RunnerHost[];
  readonly personalMcpServers?: boolean;
  readonly role?: Role;
  readonly url?: string;
  readonly rem?: number;
  readonly routes?: Record<string, Answer>;
}

describe('Accounts', () => {
  let http: Http;
  let harness: RouterTestingHarness;
  let routes: Record<string, Answer>;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  const navigation = { assign: vi.fn() };

  async function open(options: Options = {}) {
    fakeScreen(options.rem ?? 90);
    navigation.assign.mockReset();
    const notifier = fakeNotify();
    notify = notifier.notify;
    routes = {
      [ACCOUNTS]: { items: options.items ?? ALICE },
      [`GET ${C}/system-settings`]: { personalMcpServers: options.personalMcpServers ?? true },
      [`GET ${C}/me/model-access`]: options.access ?? aModelAccess(),
      [`GET ${C}/runner-hosts`]: { items: options.hosts ?? [] },
      [`GET ${C}/me/chat`]: { defaultAgentId: IDS.agent },
      [`GET ${C}/agents`]: { items: [anAgent()] },
      ...options.routes,
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            { path: 'c/:companyId/accounts', component: Accounts },
            { path: 'c/:companyId/systems/:systemId', component: SystemStub },
          ],
          withComponentInputBinding(),
        ),
        ...provideTestHttp(),
        fakeCurrentCompany(options.role ?? 'MEMBER').provider,
        notifier.provider,
        { provide: BrowserNavigation, useValue: navigation },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(options.url ?? '/c/c1/accounts');
    await answer();
  }

  /** Answers what the page asks for now, and gives back what it asked. */
  async function answer(more: Record<string, Answer> = {}): Promise<TestRequest[]> {
    Object.assign(routes, more);
    const served = await serve(http, routes);
    harness.detectChanges();
    return served;
  }

  const el = () => harness.routeNativeElement as HTMLElement;
  const overlay = () => document.querySelector('.cdk-overlay-container') as HTMLElement;
  const find = (testId: string, root: ParentNode) =>
    root.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const q = (testId: string) => find(testId, el());
  const inPanel = (testId: string) => find(testId, overlay());
  const row = (systemId: string) =>
    el().querySelector<HTMLElement>(`[data-testid=account][data-system="${systemId}"]`)!;
  const control = (systemId: string) => row(systemId).querySelector<HTMLElement>('a, button')!;
  const groups = () => [...el().querySelectorAll('app-row-group h2')].map((h) => words(h));
  const body = (served: TestRequest[], method: string) =>
    served.find((r) => r.request.method === method)?.request.body;

  async function click(target: HTMLElement | null, more: Record<string, Answer> = {}) {
    target!.click();
    return answer(more);
  }

  afterEach(() => {
    http.verify();
    overlay()?.replaceChildren();
    vi.unstubAllGlobals();
  });

  // --- The page ---------------------------------------------------------------------------------

  it('says on one page whom one acts as and who pays, as on a computer', async () => {
    await open({ items: [brokenGithub, ...ALICE.slice(1), aChatAccount()] });
    expect(words(el().querySelector('h1'))).toBe('You');
    expect(groups()).toEqual([
      'Needs you',
      'You act as',
      'Chats',
      'Your budget',
      'Instead of your budget',
      'Your own MCP servers',
      'Your runner hosts',
    ]);
    expect(words(row(IDS.github))).toBe('GitHub Sign in again alice-novak stopped working');
    expect(words(row(IDS.jira))).toBe('Jira Through Analysts, read-only');
    expect(words(row(IDS.slack))).toBe('Acme Slack Linked Messages go to Business analyst');
    // One's own server that is connected opens its page.
    expect(words(row(IDS.crm))).toBe('My CRM Your own account, with a token');
    expect(control(IDS.crm).getAttribute('href')).toBe(`/c/c1/systems/${IDS.crm}?tab=tools`);
  });

  it('starts a phone with the budget, and ends with what pays instead', async () => {
    await open({ items: [brokenGithub, ...ALICE.slice(1)], rem: 24 });
    expect(groups()).toEqual([
      'Needs you',
      'You act as',
      'Your own MCP servers',
      'Your runner hosts',
      'Instead of your budget',
    ]);
    const budget = q('budget')!;
    expect(budget.compareDocumentPosition(row(IDS.github))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('is not orange while nothing waits for the reader, an admin’s account included', async () => {
    await open({
      items: [
        aMyAccount(),
        { ...jiraThroughAnalysts, binding: 'RECONNECT_COMPANY' },
        aChatAccount(false),
      ],
    });
    expect(q('accounts-needs')).toBeNull();
    expect(words(row(IDS.jira))).toBe('Jira Waits for an admin Through Analysts');
    expect(words(row(IDS.slack))).toContain('Not linked');
    expect(el().querySelector('.text-human')).toBeNull();
  });

  it('leaves out a webhook system, where nobody connects an account', async () => {
    const hook = aSystemRef({
      id: IDS.hook,
      name: 'Ops alerts',
      handle: 'ops_alerts',
      kind: 'WEBHOOK',
    });
    await open({
      items: [...ALICE, aMyAccount({ system: hook, account: null, binding: 'CONNECT' })],
    });
    expect(row(IDS.hook)).toBeNull();
    expect(row(IDS.github)).not.toBeNull();
  });

  it('opens nothing for a system that needs no account', async () => {
    await open({
      items: [{ ...jiraThroughAnalysts, binding: 'NOT_NEEDED', grants: [] }],
    });
    expect(control(IDS.jira)).toBeNull();
    expect(words(row(IDS.jira))).toBe('Jira No account needed');
  });

  it('says what to do without any system, and points an admin to Systems', async () => {
    await open({ items: [], role: 'ADMIN' });
    expect(words(q('systems-empty'))).toContain('No systems yet');
    expect(q('systems-empty')!.querySelector('a')?.getAttribute('href')).toBe('/c/c1/systems');
    expect(q('personal-empty')).not.toBeNull();
    expect(words(q('hosts-empty'))).toContain('A machine of yours with Docker');
  });

  it('says why the accounts could not be read, and reads them again', async () => {
    await open({ routes: { [ACCOUNTS]: new Refuse(500, 'INTERNAL') } });
    expect(words(el())).toContain("Couldn't load your accounts");
    await click(el().querySelector<HTMLElement>('[role=alert] button'), {
      [ACCOUNTS]: { items: ALICE },
    });
    expect(row(IDS.github)).not.toBeNull();
  });

  it.each`
    fragment                      | testId             | heading
    ${`system-${IDS.jira}`}       | ${'account-panel'} | ${'Connect Jira'}
    ${`system-${IDS.crm}`}        | ${'account-panel'} | ${'My CRM'}
    ${`chat-${IDS.slack}`}        | ${'chat-panel'}    | ${'Acme Slack'}
    ${`host-${IDS.personalHost}`} | ${'host-panel'}    | ${'alice-macbook'}
  `('opens what a link names: #$fragment', async ({ fragment, testId, heading }) => {
    await open({
      items: [...ALICE, aChatAccount()],
      hosts: [aPersonalRunnerHost()],
      url: `/c/c1/accounts?tab=systems#${fragment}`,
    });
    expect(words(inPanel(testId)?.querySelector('h2'))).toBe(heading);
  });

  it('brings the runner hosts into view for an address of when they had a tab', async () => {
    await open({ url: '/c/c1/accounts?tab=hosts', hosts: [aPersonalRunnerHost()] });
    expect(document.activeElement?.id).toBe('hosts');
  });

  // --- One account ------------------------------------------------------------------------------

  it('says who one is on a system, and lets one sign in as someone else', async () => {
    await open();
    await click(control(IDS.github));
    const panel = inPanel('account-panel')!;
    expect(words(panel.querySelector('h2'))).toBe('GitHub');
    expect(words(inPanel('account-facts'))).toContain('You are alice-novak');
    expect(words(inPanel('account-facts'))).toContain(', by signing in');
    expect(panel.querySelector('#account-token')).toBeNull();

    await click(inPanel('account-paste-token'));
    expect(words(panel.querySelector('h2'))).toBe('A new token for GitHub');
    expect(panel.querySelector('#account-token')).not.toBeNull();
    expect(inPanel('account-facts')).toBeNull();
    await click([...panel.querySelectorAll('button')].find((b) => words(b) === 'Back')!);
    expect(words(panel.querySelector('h2'))).toBe('GitHub');

    const served = await click(inPanel('account-sign-in'), {
      [`POST ${C}/me/accounts/${IDS.github}/oauth`]: {
        authorizationUrl: 'https://github.test/login/oauth/authorize?state=s',
      },
    });
    expect(body(served, 'POST')).toEqual({ returnTo: '/c/c1/accounts' });
    expect(navigation.assign).toHaveBeenCalledWith(
      'https://github.test/login/oauth/authorize?state=s',
    );
  });

  it('says why an account stopped working, and how to connect it again', async () => {
    await open({ items: [brokenGithub] });
    await click(control(IDS.github));
    expect(words(inPanel('account-says'))).toBe(
      'GitHub refused alice-novak. What acts as you there waits until you sign in again.',
    );
    expect(words(inPanel('account-error'))).toBe('Bad credentials');
    expect(words(inPanel('account-sign-in'))).toBe('Sign in with GitHub');
    expect(words(inPanel('save-token'))).toBe('Use the token');
    expect(inPanel('account-disconnect')).not.toBeNull();
  });

  it('says that a sign-in could not start', async () => {
    await open({ items: [brokenGithub] });
    await click(control(IDS.github));
    await click(inPanel('account-sign-in'), {
      [`POST ${C}/me/accounts/${IDS.github}/oauth`]: new Refuse(409, 'OAUTH_NOT_AVAILABLE'),
    });
    expect(navigation.assign).not.toHaveBeenCalled();
    expect(notify.error).toHaveBeenCalledWith(
      'Couldn’t sign in to GitHub',
      new Error('GitHub offers no sign-in here. Paste a token instead.'),
    );
  });

  it('connects a pasted token, after saying a refusal in the system’s words', async () => {
    await open();
    await click(control(IDS.jira));
    const panel = inPanel('account-panel')!;
    expect(words(panel.querySelector('h2'))).toBe('Connect Jira');
    expect(words(inPanel('account-says'))).toContain('Agents act as svc-reader, lent to Analysts');
    expect(inPanel('account-sign-in')).toBeNull();
    expect(inPanel('account-disconnect')).toBeNull();
    expect(words(panel)).toContain('A personal access token of your own Jira account');

    const store = `PUT ${C}/me/accounts/${IDS.jira}/token`;
    typeInto(panel.querySelector('#account-token'), 'jira-wrong');
    submitForm(panel.querySelector('#account-token-form'));
    const refused = await answer({
      [store]: new Refuse(400, 'ACCOUNT_REFUSED', {
        detail: 'The system refused the token: Jira answered 401 when asked whose the token is',
      }),
    });
    expect(body(refused, 'PUT')).toEqual({ token: 'jira-wrong' });
    expect(words(inPanel('token-error'))).toBe('Jira answered 401 when asked whose the token is.');
    expect(panel.textContent).not.toContain('jira-wrong');

    typeInto(panel.querySelector('#account-token'), 'jira-token-alice');
    submitForm(panel.querySelector('#account-token-form'));
    const account = anAccount({
      id: 'acc-jira',
      systemId: IDS.jira,
      kind: 'TOKEN',
      login: 'alice',
    });
    await answer({
      [store]: account,
      [ACCOUNTS]: { items: [{ ...jiraThroughAnalysts, account, binding: 'OWN' }] },
    });
    expect(words(row(IDS.jira))).toBe('Jira Your own account, alice');
    expect(inPanel('account-panel')).toBeNull();
    expect(notify.success).toHaveBeenCalledWith(
      'Jira is connected',
      'Agents act there as you: alice.',
    );
  });

  it('asks for a token before it sends none', async () => {
    await open();
    await click(control(IDS.jira));
    submitForm(overlay().querySelector('#account-token-form'));
    const served = await answer();
    expect(served).toHaveLength(0);
    expect(words(inPanel('account-panel'))).toContain('Paste the token.');
  });

  it('disconnects after asking, and acts through the group again', async () => {
    const own = {
      ...jiraThroughAnalysts,
      account: anAccount({ systemId: IDS.jira, kind: 'TOKEN' }),
      binding: 'OWN',
    } as const;
    await open({ items: [own] });
    await click(control(IDS.jira));
    await click(inPanel('account-disconnect'));
    expect(words(overlay().querySelector('h2'))).toBe('Disconnect Jira?');
    expect(words(overlay())).toContain('Tinfirm deletes your token.');
    expect(words(overlay())).toContain('New ones act through your group instead.');
    await click(inPanel('confirm-disconnect'), {
      [`DELETE ${C}/me/accounts/${IDS.jira}`]: null,
      [ACCOUNTS]: { items: [jiraThroughAnalysts] },
    });
    expect(words(row(IDS.jira))).toBe('Jira Through Analysts, read-only');
    expect(notify.success).toHaveBeenCalledWith('Jira is disconnected');
  });

  it('says once that a sign-in connected the account', async () => {
    await open({ url: `/c/c1/accounts?account=connected&system=${IDS.github}` });
    const result = q('sign-in-result')!;
    expect(result.getAttribute('role')).toBe('status');
    expect(words(result)).toBe('GitHub is connected. Agents act there as you: alice-novak.');
    expect(TestBed.inject(Router).url).toBe('/c/c1/accounts');
    await click(result.querySelector('button'));
    expect(q('sign-in-result')).toBeNull();
  });

  it.each`
    account               | says
    ${'denied'}           | ${'You declined at the system, so nothing was connected.'}
    ${'identity_in_use'}  | ${'already belongs to someone else'}
    ${'site_not_granted'} | ${'Jira site'}
  `('says why a sign-in did not connect: $account', async ({ account, says }) => {
    await open({ url: `/c/c1/accounts?account=${account}` });
    expect(q('sign-in-result')!.getAttribute('role')).toBe('alert');
    expect(words(q('sign-in-result'))).toContain(says);
  });

  // --- Chats ------------------------------------------------------------------------------------

  it('reads the agent of one’s direct messages only once a chat is linked', async () => {
    await open({ items: [aChatAccount(false)] });
    await click(control(IDS.slack));
    expect(words(inPanel('chat-says'))).toBe(
      'Send the Tinfirm bot a direct message in Slack: it answers with a link that you confirm here, once.',
    );
    expect(inPanel('chat-agent')).toBeNull();
    expect(inPanel('chat-unlink')).toBeNull();
    expect(inPanel('chat-sign-in')).toBeNull();
  });

  it('changes the agent of one’s direct messages, and puts it back when refused', async () => {
    await open({ items: [aChatAccount()] });
    await click(control(IDS.slack));
    expect(words(inPanel('chat-facts'))).toContain('You are U04ABC123');
    const select = overlay().querySelector<HTMLSelectElement>('#chat-default-agent')!;
    expect(select.value).toBe(IDS.agent);
    expect([...select.options].map((o) => words(o))).toEqual([
      'Ask me each time',
      `Business analyst (@${anAgent().handle})`,
    ]);

    select.value = '';
    select.dispatchEvent(new Event('change'));
    const save = `PUT ${C}/me/chat`;
    const served = await answer({ [save]: { defaultAgentId: null } });
    expect(body(served, 'PUT')).toEqual({ defaultAgentId: null });
    expect(words(row(IDS.slack))).toBe('Acme Slack Linked The bot asks which agent each time');

    select.value = IDS.agent;
    select.dispatchEvent(new Event('change'));
    await answer({ [save]: new Refuse(404, 'NOT_FOUND') });
    expect(notify.error).toHaveBeenCalled();
    expect(words(row(IDS.slack))).toContain('The bot asks');
  });

  it('signs in to Slack where its app lets the member', async () => {
    await open({ items: [aChatAccount(true, { oauthAvailable: true })] });
    await click(control(IDS.slack));
    await click(inPanel('chat-sign-in'), {
      [`POST ${C}/me/accounts/${IDS.slack}/oauth`]: { authorizationUrl: 'https://slack.test/o' },
    });
    expect(navigation.assign).toHaveBeenCalledWith('https://slack.test/o');
  });

  it('puts a refused Slack sign-in under what needs the reader', async () => {
    const account = { ...aChatAccount().account!, kind: 'OAUTH', status: 'RECONNECT' } as const;
    await open({ items: [aChatAccount(true, { oauthAvailable: true, account })] });
    expect(q('accounts-needs')!.contains(row(IDS.slack))).toBe(true);
    expect(q('accounts-chats')).toBeNull();
    await click(control(IDS.slack));
    expect(words(inPanel('chat-sign-in'))).toBe('Sign in again');
    await click(inPanel('chat-unlink'));
    expect(words(overlay())).toContain('agents no longer read Slack as you');
  });

  it('unlinks a chat after asking, and says a refusal in the dialog', async () => {
    await open({ items: [aChatAccount()] });
    await click(control(IDS.slack));
    await click(inPanel('chat-unlink'));
    expect(words(overlay().querySelector('h2'))).toBe('Unlink Acme Slack?');
    const unlink = `DELETE ${C}/me/accounts/${IDS.slack}`;
    await click(inPanel('confirm-chat-unlink'), { [unlink]: new Refuse(500, 'INTERNAL') });
    expect(overlay().querySelector('[role=alert]')).not.toBeNull();
    await click(inPanel('confirm-chat-unlink'), {
      [unlink]: null,
      [ACCOUNTS]: { items: [aChatAccount(false)] },
    });
    expect(words(row(IDS.slack))).toContain('Not linked');
    expect(notify.success).toHaveBeenCalledWith('Acme Slack is unlinked');
  });

  // --- Your own MCP servers ---------------------------------------------------------------------

  it('says that personal MCP servers are switched off, and offers none', async () => {
    await open({ items: [crm({ binding: 'UNAVAILABLE' })], personalMcpServers: false });
    expect(q('add-mcp-server')).toBeNull();
    expect(words(q('personal-off'))).toContain('Switched off in this company.');
    expect(words(row(IDS.crm))).toBe('My CRM Switched off');
    // What is left to do: look at it, or take one's account off it.
    await click(control(IDS.crm));
    expect(overlay().querySelector('#account-token')).toBeNull();
    expect(inPanel('account-system-page')!.getAttribute('href')).toBe(`/c/c1/systems/${IDS.crm}`);
    expect(inPanel('account-disconnect')).not.toBeNull();
  });

  it('connects an account on one’s own server', async () => {
    await open({ items: [crm({ account: null, binding: 'CONNECT' })] });
    expect(words(row(IDS.crm))).toContain('Not connected');
    await click(control(IDS.crm));
    expect(words(overlay().querySelector('h2'))).toBe('Connect My CRM');
    expect(inPanel('account-system-page')).not.toBeNull();
  });

  const SYSTEMS = `POST ${C}/systems`;

  it('adds one’s own MCP server and opens its page', async () => {
    await open();
    await click(q('add-mcp-server'));
    const panel = inPanel('mcp-server-dialog')!;
    typeInto(panel.querySelector('#mcp-server-name'), 'My notes');
    typeInto(panel.querySelector('#mcp-server-url'), 'http://127.0.0.1:9000/mcp');
    submitForm(panel.querySelector('#mcp-server-form'));
    const refused = await answer({
      [SYSTEMS]: new Refuse(400, 'INVALID_BASE_URL', {
        detail:
          'baseUrl is not usable: the host 127.0.0.1 resolves to a loopback address (127.0.0.1)',
      }),
    });
    expect(body(refused, 'POST')).toEqual({
      name: 'My notes',
      kind: 'MCP',
      personal: true,
      baseUrl: 'http://127.0.0.1:9000/mcp',
    });
    expect(words(panel)).toContain(
      'Tinfirm may not call this address: the host 127.0.0.1 resolves to a loopback address (127.0.0.1).',
    );

    typeInto(panel.querySelector('#mcp-server-url'), 'https://notes.example.com/mcp');
    typeInto(panel.querySelector('#mcp-server-header'), 'X-Api-Key');
    submitForm(panel.querySelector('#mcp-server-form'));
    const created = await answer({
      [SYSTEMS]: aPersonalMcpServer({ id: 'sys-notes', name: 'My notes' }),
    });
    expect(body(created, 'POST')).toEqual({
      name: 'My notes',
      kind: 'MCP',
      personal: true,
      baseUrl: 'https://notes.example.com/mcp',
      authHeader: 'X-Api-Key',
    });
    expect(TestBed.inject(Router).url).toBe('/c/c1/systems/sys-notes?tab=tools');
    expect(notify.success).toHaveBeenCalledWith(
      'My notes is added',
      'Only you see it. Connect your account on it: Tinfirm then reads its tools by itself.',
    );
  });

  it('adds one that needs no account, once it answers without one (ADR-0134)', async () => {
    await open();
    await click(q('add-mcp-server'));
    const panel = inPanel('mcp-server-dialog')!;
    typeInto(panel.querySelector('#mcp-server-name'), 'Docs');
    typeInto(panel.querySelector('#mcp-server-url'), 'https://docs.example.com/mcp');
    typeInto(panel.querySelector('#mcp-server-header'), 'Bad Header');
    await click(panel.querySelector<HTMLInputElement>('#mcp-server-no-account'));
    // No token, so no header for one: what was typed there blocks nothing and is not sent.
    expect(panel.querySelector('#mcp-server-header')).toBeNull();
    submitForm(panel.querySelector('#mcp-server-form'));
    const refused = await answer({
      [SYSTEMS]: new Refuse(400, 'CREDENTIAL_REQUIRED', { detail: 'Docs asks for a credential' }),
    });
    expect(body(refused, 'POST')).toEqual({
      name: 'Docs',
      kind: 'MCP',
      personal: true,
      baseUrl: 'https://docs.example.com/mcp',
      accountsRequired: false,
    });
    expect(words(inPanel('mcp-server-error'))).toBe(
      'Docs asks for a credential. Turn “Needs no account” off to use accounts with it.',
    );
    submitForm(panel.querySelector('#mcp-server-form'));
    await answer({
      [SYSTEMS]: aPersonalMcpServer({ id: 'sys-docs', name: 'Docs', accountsRequired: false }),
    });
    expect(TestBed.inject(Router).url).toBe('/c/c1/systems/sys-docs?tab=tools');
    expect(notify.success).toHaveBeenCalledWith(
      'Docs is added',
      'Only you see it, and it needs no account. Say here what each of its tools does.',
    );
  });

  it('checks the server’s fields before asking', async () => {
    await open();
    await click(q('add-mcp-server'));
    const panel = inPanel('mcp-server-dialog')!;
    typeInto(panel.querySelector('#mcp-server-url'), 'notes.example.com');
    typeInto(panel.querySelector('#mcp-server-header'), 'Bad Header');
    submitForm(panel.querySelector('#mcp-server-form'));
    expect(await answer()).toHaveLength(0);
    expect(words(panel)).toContain('Name the server.');
    expect(words(panel)).toContain('Enter the address with its scheme');
    expect(words(panel)).toContain('Letters, digits and dashes');
  });

  // --- Your runner hosts ------------------------------------------------------------------------

  it('lists only the reader’s own hosts, each with its details', async () => {
    // An admin's list holds the company's hosts too; they are under Systems.
    await open({
      role: 'ADMIN',
      hosts: [
        aRunnerHost(),
        aPersonalRunnerHost(),
        aPersonalRunnerHost({
          id: 'h-2',
          name: 'alice-desktop',
          online: false,
          lastSeenAt: '2026-10-12T06:00:00Z',
        }),
      ],
    });
    expect(q('accounts-hosts')!.querySelectorAll('li')).toHaveLength(2);
    expect(words(q('host-row-alice-macbook'))).toBe('alice-macbook Online 0 of 1 runs now');
    expect(words(q('host-row-alice-desktop'))).toBe('alice-desktop Offline since Oct 12, 2026');
    await click(q('host-row-alice-macbook'));
    expect(words(inPanel('host-state'))).toBe('Online');
    expect(words(inPanel('host-subscription'))).toContain('claude-max');
    expect(words(inPanel('host-panel'))).toContain('in every company you belong to');
  });

  it('adds a host of one’s own and shows its token once', async () => {
    await open();
    await click(q('open-register-host'));
    typeInto(overlay().querySelector('#runner-host-name'), 'alice-desktop');
    submitForm(overlay().querySelector('#register-runner-host-form'));
    const host = aPersonalRunnerHost({
      id: 'h-new',
      name: 'alice-desktop',
      online: false,
      lastSeenAt: null,
      credentials: [],
    });
    const served = await answer({
      [`POST ${C}/runner-hosts`]: {
        runnerHost: host,
        token: TOKEN,
        connectUrl: 'wss://tinfirm.acme.test/api/runner/v1/connect',
      },
      [`GET ${C}/runner-hosts`]: { items: [host] },
    });
    expect(body(served, 'POST')).toEqual({ name: 'alice-desktop', scope: 'PERSONAL' });
    expect(words(overlay())).toContain(
      `tinfirm-runner-host login --server https://tinfirm.acme.test --token ${TOKEN}`,
    );
    expect(words(overlay())).toContain('credential add claude --label claude-max');
    await click(inPanel('runner-host-done'));
    expect(document.body.textContent).not.toContain(TOKEN);
    expect(words(q('host-row-alice-desktop'))).toBe('alice-desktop Offline not connected yet');
  });

  it('sets how many runs a host takes, and says a refusal', async () => {
    const host = aPersonalRunnerHost({ maxConcurrentRunsCeiling: 4 });
    await open({ hosts: [host] });
    await click(q('host-row-alice-macbook'));
    const select = overlay().querySelector<HTMLSelectElement>(`#host-capacity-${host.id}`)!;
    const save = `PATCH ${C}/runner-hosts/${host.id}`;
    select.value = '2';
    select.dispatchEvent(new Event('change'));
    const served = await answer({
      [save]: { ...host, desiredMaxConcurrentRuns: 2, configPending: true },
    });
    expect(body(served, 'PATCH')).toEqual({ desiredMaxConcurrentRuns: 2 });
    expect(words(inPanel('host-pending'))).toBe('Waiting for alice-macbook to apply the change.');

    select.value = '';
    select.dispatchEvent(new Event('change'));
    const cleared = await answer({ [save]: new Refuse(400, 'VALIDATION_FAILED') });
    expect(body(cleared, 'PATCH')).toEqual({ clearDesiredMaxConcurrentRuns: true });
    expect(words(inPanel('host-capacity-error'))).toBe('Choose a number from 1 to 16.');
  });

  it('removes a host after asking, and says why it cannot', async () => {
    await open({ hosts: [aPersonalRunnerHost()] });
    await click(q('host-row-alice-macbook'));
    await click(inPanel('host-remove'));
    expect(words(overlay().querySelector('h2'))).toBe('Remove alice-macbook?');
    const remove = `DELETE ${C}/runner-hosts/${IDS.personalHost}`;
    await click(inPanel('confirm-remove-host'), {
      [remove]: new Refuse(409, 'RUNNER_HOST_HAS_ACTIVE_RUNS'),
    });
    expect(words(inPanel('remove-host-error'))).toContain(
      'Runs are queued for or running on this runner host.',
    );
    await click(inPanel('confirm-remove-host'), { [remove]: null });
    expect(q('host-row-alice-macbook')).toBeNull();
    expect(notify.success).toHaveBeenCalledWith(
      'alice-macbook is removed',
      'Its token no longer works.',
    );
  });

  // --- Who pays ---------------------------------------------------------------------------------

  it('says what is left of the budget, and the rest of it in a panel', async () => {
    await open({
      access: aModelAccess({
        budgetUsd: 80,
        budgetOverridden: true,
        models: ['claude-sonnet-4-5'],
        modelsOverridden: true,
      }),
    });
    const line = q('budget')!;
    expect(line.getAttribute('href')).toBe('/c/c1/accounts/spend');
    expect(words(line)).toBe('$68.20 left of your $80.00 Resets 1 Nov');
    expect(line.querySelector('[role=meter]')!.getAttribute('aria-valuenow')).toBe('15');
    expect(words(q('budget-details'))).toBe('What your budget pays for claude-sonnet-4-5');
    await click(q('budget-details'));
    expect(words(inPanel('budget-whose'))).toBe(
      'Budget $80.00 per 30 days Set for you by an admin',
    );
    expect(words(inPanel('budget-spent'))).toBe('Spent $11.80');
    expect(words(inPanel('budget-resets'))).toBe('Starts over 1 Nov');
    expect(words(inPanel('budget-models'))).toBe(
      'Pays for claude-sonnet-4-5 Set for you by an admin',
    );
    expect(words(inPanel('budget-panel'))).toContain('last reported it');
  });

  it.each`
    case                   | access                                              | notice       | says
    ${'spent until 1 Nov'} | ${{ keyStatus: 'BUDGET_SPENT', spentUsd: 50 }}      | ${'spent'}   | ${'Your budget is spent until 1 Nov'}
    ${'blocked'}           | ${{ keyStatus: 'BLOCKED' }}                         | ${'blocked'} | ${'Your budget is blocked'}
    ${'an error'}          | ${{ keyStatus: 'ERROR', lastError: 'Key refused' }} | ${'error'}   | ${'The model gateway answered: Key refused.'}
    ${'no key yet'}        | ${{ keyStatus: null }}                              | ${'pending'} | ${'Your budget is being set up'}
  `('says when the budget is $case', async ({ access, notice, says }) => {
    await open({ access: aModelAccess(access) });
    expect(q('budget-notice')!.getAttribute('data-notice')).toBe(notice);
    expect(words(q('budget-notice'))).toContain(says);
    expect(q('budget')).not.toBeNull();
  });

  it.each`
    role        | href
    ${'ADMIN'}  | ${'/c/c1/models'}
    ${'MEMBER'} | ${undefined}
  `('says that no gateway is set up, and links it for $role', async ({ role, href }) => {
    await open({
      role,
      access: aModelAccess({ gatewayConfigured: false, keyStatus: null, spentUsd: null }),
    });
    expect(words(q('budget-notice'))).toContain('Model access is not set up yet');
    expect(q('budget-notice')!.querySelector('a')?.getAttribute('href')).toBe(href);
    expect(q('budget')).toBeNull();
    expect(q('budget-details')).toBeNull();
  });

  it('says why the budget could not be read', async () => {
    await open({ routes: { [`GET ${C}/me/model-access`]: new Refuse(503, 'UNAVAILABLE') } });
    expect(words(el())).toContain("Couldn't load your budget");
    expect(row(IDS.github)).not.toBeNull();
  });

  it('lists one’s subscriptions by status, each with its host', async () => {
    await open({
      hosts: [aPersonalRunnerHost()],
      access: aModelAccess({
        subscriptions: [
          aSubscription(),
          aSubscription({
            kind: 'CODEX_CHATGPT_AUTH',
            label: 'chatgpt',
            runtimes: ['CODEX'],
            status: 'COOLDOWN',
          }),
          aSubscription({
            label: 'old-key',
            kind: 'ANTHROPIC_API_KEY',
            status: 'INVALID',
            reported: false,
          }),
        ],
      }),
    });
    expect(words(q('subscriptions'))).toBe(
      'Your subscriptions old-key on alice-macbook no longer works',
    );
    await click(q('subscriptions'));
    const rows = [...overlay().querySelectorAll<HTMLElement>('[data-testid=subscription]')];
    expect(rows.map((r) => r.getAttribute('data-status'))).toEqual([
      'AVAILABLE',
      'COOLDOWN',
      'INVALID',
    ]);
    expect(words(rows[0])).toBe(
      'claude-max Claude subscription on alice-macbook, for Claude Code Available',
    );
    expect(words(rows[1])).toContain('Cooling down');
    expect(words(rows[2])).toContain('Not reported when the host last connected');
    await click(rows[0].querySelector('button'));
    expect(words(inPanel('host-panel')?.querySelector('h2'))).toBe('alice-macbook');
  });

  it('leads from no subscription to adding a runner host', async () => {
    await open();
    expect(words(q('subscriptions'))).toContain('None. A Claude or ChatGPT plan can pay');
    await click(q('subscriptions'));
    expect(words(inPanel('subscriptions-empty'))).toContain('Add a runner host of your own');
    await click(inPanel('subscriptions-add-host'));
    expect(overlay().querySelector('#runner-host-name')).not.toBeNull();
  });

  it('offers a model key only at a gateway whose keys its team makes (ADR-0094)', async () => {
    await open();
    expect(q('model-key')).toBeNull();
  });

  it('takes one’s model key, and shows its last characters', async () => {
    await open({ access: aModelAccess({ canEnterOwnKey: true }) });
    expect(words(q('model-key'))).toBe('Your model key None. Paste one to pay with it');
    await click(q('model-key'));
    typeInto(overlay().querySelector('#my-model-key'), 'sk-my-key-from-the-team-zz99');
    await answer();
    submitForm(overlay().querySelector('#my-model-key-form'));
    await answer({
      [`PUT ${C}/me/model-access/key`]: aModelAccess({
        canEnterOwnKey: true,
        keyProvided: true,
        keyProvidedBySelf: true,
        keyHint: 'zz99',
      }),
    });
    expect(words(q('model-key'))).toBe('Your model key Ends in zz99');
    expect(inPanel('my-model-key')).toBeNull();
  });
});
