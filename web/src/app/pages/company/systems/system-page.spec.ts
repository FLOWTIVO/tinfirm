import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type {
  ExternalSystem,
  InboxItem,
  KillSwitches,
  Role,
  SystemCredential,
  SystemTestResult,
  SystemTool,
  WebhookDeliveryPage,
} from '../../../api/generated/models';
import { InboxCounts } from '../../../core/inbox-counts';
import { ListChanges } from '../../../core/list-changes';
import {
  aCatalogue,
  aFeedSystem,
  aJiraSystem,
  aNewSlackSystem,
  aPausedSystem,
  aPersonalMcpServer,
  aSlackSystem,
  aSystem,
  aSystemCredential,
  aSystemCredentialList,
  aSystemRepository,
  aSystemTool,
  aTeamsSystem,
  aTriggerSummary,
  aWebhookDelivery,
  aWebhookSystem,
  IDS,
  INBOX_ITEMS,
  noSwitches,
} from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  fakeScreen,
  problem,
  provideTestHttp,
  settle,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { SystemPage } from './system-page';

@Component({ selector: 'app-list-stub', template: '<h1>List</h1>' })
class ListStub {}

const C = '/api/companies/c1';
const API = `${C}/systems`;

/** What the page's parts read besides the system itself. */
interface Around {
  tools?: SystemTool[];
  switches?: KillSwitches;
  triggers?: unknown[];
  deliveries?: WebhookDeliveryPage;
  credentials?: SystemCredential[];
  inbox?: InboxItem[];
  /** What the address says after the system: `?tab=tools`. */
  at?: string;
  /** How wide the screen is, in rem. */
  rem?: number;
}

const AN_MCP_SERVER = aPersonalMcpServer({ personal: false, name: 'Notes' });
const A_GIT_HOST = aSystem({ kind: 'GIT', baseUrl: null, app: null, receivesData: false });

describe('SystemPage', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  /** What the page's parts read, answered as a company that has nothing switched off. */
  function routes(system: ExternalSystem, around: Around = {}): Record<string, Answer> {
    const at = `${API}/${system.id}`;
    return {
      [`GET ${at}`]: system,
      [`GET ${at}/repositories`]: { items: [aSystemRepository()] },
      [`GET ${at}/tools`]: aCatalogue(around.tools ?? [aSystemTool()]),
      [`GET ${at}/polls`]: { items: [] },
      [`GET ${at}/chat/channels`]: { items: [] },
      [`GET ${at}/webhook/deliveries`]: around.deliveries ?? { items: [aWebhookDelivery()] },
      [`GET ${at}/credentials`]: aSystemCredentialList(
        around.credentials ?? [aSystemCredential({ systemId: system.id })],
      ),
      [`GET ${C}/triggers`]: { items: around.triggers ?? [] },
      [`GET ${C}/kill-switches`]: around.switches ?? noSwitches(),
      [`GET ${C}/service-identities`]: { items: [], nextCursor: null },
    };
  }

  /** Opens the page of the system and answers what it reads. */
  async function open(
    system: ExternalSystem,
    role: Role = 'ADMIN',
    around: Around = {},
    answers: Record<string, Answer> = {},
  ): Promise<void> {
    fakeScreen(around.rem ?? 64);
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            { path: 'c/:companyId/systems', component: ListStub },
            { path: 'c/:companyId/accounts', component: ListStub },
            { path: 'c/:companyId/systems/:systemId', component: SystemPage },
          ],
          withComponentInputBinding(),
        ),
        ...provideTestHttp(),
        fakeCurrentCompany(role).provider,
        {
          provide: InboxCounts,
          useValue: { items: () => around.inbox ?? [], refresh: () => undefined },
        },
        notifier.provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/c/c1/systems/${system.id}${around.at ?? ''}`);
    await settle();
    await serve(http, { ...routes(system, around), ...answers });
    harness.detectChanges();
  }

  const el = () => harness.routeNativeElement as HTMLElement;
  const by = (testId: string) => el().querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const overlay = () => document.querySelector('.cdk-overlay-container');
  const over = (testId: string) =>
    document.querySelector<HTMLElement>(`.cdk-overlay-container [data-testid="${testId}"]`);
  const part = (id: string) => el().querySelector<HTMLElement>(`[data-part=${id}]`);
  const tabs = () => [...el().querySelectorAll('[role=tab]')].map((node) => words(node));
  const url = () => TestBed.inject(Router).url;
  /** The page's own buttons, in order. */
  const buttons = () =>
    [
      'resume-system',
      'test-again',
      'set-bot',
      'add-credential',
      'add-repository',
      'mapping-try-open',
      'mapping-save',
    ].filter((id) => by(id) && !by(id)!.closest('[data-part]'));

  async function click(target: HTMLElement | null): Promise<void> {
    target!.click();
    await settle();
    harness.detectChanges();
  }

  const openTab = (id: string) => click(by(`tab-${id}`));

  async function menu(item: string): Promise<void> {
    await click(by('system-menu'));
    await click(over(item));
  }

  /** Runs the test in its open panel, which ends as given. */
  async function test(system: ExternalSystem, result: Partial<SystemTestResult>): Promise<void> {
    await click(over('test-system'));
    http
      .expectOne((r) => r.url === `${API}/${system.id}/test` && r.method === 'POST')
      .flush({
        ok: true,
        withAccount: true,
        credentialRequired: false,
        message: 'Reached',
        ...result,
      });
    await settle();
  }

  afterEach(() => {
    http.verify();
    overlay()?.replaceChildren();
    vi.unstubAllGlobals();
  });

  describe('its parts', () => {
    it.each`
      name               | system              | labels
      ${'GitHub'}        | ${aSystem()}        | ${['Accounts 1', 'Tools 1', 'Repositories 1', 'Setup']}
      ${'Jira'}          | ${aJiraSystem()}    | ${['Accounts 1', 'Tools 1', 'Setup']}
      ${'a git host'}    | ${A_GIT_HOST}       | ${['Repositories 1', 'Accounts 1', 'Setup']}
      ${'an MCP server'} | ${AN_MCP_SERVER}    | ${['Tools 1', 'Accounts 1', 'Setup']}
      ${'Slack'}         | ${aSlackSystem()}   | ${['Channels', 'Accounts 1', 'Tools 1', 'Setup']}
      ${'Teams'}         | ${aTeamsSystem()}   | ${['Channels', 'Accounts 1', 'Setup']}
      ${'a webhook'}     | ${aWebhookSystem()} | ${['Deliveries 1', 'Mapping', 'Setup']}
      ${'a feed'}        | ${aFeedSystem()}    | ${['Items 1', 'Setup']}
    `('opens $name on its first part, and counts what each holds', async ({ system, labels }) => {
      await open(system);
      expect(tabs()).toEqual(labels);
      const shown = [...el().querySelectorAll<HTMLElement>('[data-part]')].filter((p) => !p.hidden);
      expect(shown).toHaveLength(1);
      expect(words(by(`tab-${shown[0].dataset['part']}`))).toBe(labels[0]);
    });

    it('shows one part at a time, and keeps the open one in the address', async () => {
      await open(aSystem());
      expect(part('accounts')?.hidden).toBe(false);
      expect(part('tools')?.hidden).toBe(true);
      await openTab('tools');
      expect(url()).toBe('/c/c1/systems/sys-github?tab=tools');
      expect(part('tools')?.hidden).toBe(false);
      expect(part('accounts')?.hidden).toBe(true);
      // The first part needs no word in the address.
      await openTab('accounts');
      expect(url()).toBe('/c/c1/systems/sys-github');
    });

    it.each`
      at                     | shown
      ${'?tab=repositories'} | ${'repositories'}
      ${'?tab=bot'}          | ${'setup'}
      ${'?tab=triggers'}     | ${'setup'}
      ${'?tab=overview'}     | ${'accounts'}
      ${'?tab=deliveries'}   | ${'accounts'}
    `('opens the part an address names, of an earlier version too: $at', async ({ at, shown }) => {
      await open(aSystem(), 'ADMIN', { at });
      expect(part(shown)?.hidden).toBe(false);
      // Its triggers open in a panel over the Setup.
      expect(!!overlay()?.textContent?.includes('Triggers on GitHub')).toBe(at === '?tab=triggers');
    });

    it('opens the accounts for an address that names one', async () => {
      await open(AN_MCP_SERVER, 'ADMIN', { at: '#credential-cred-reader' });
      expect(part('accounts')?.hidden).toBe(false);
    });

    it('marks the tabs of the tools to confirm and of an account that stopped working', async () => {
      await open(AN_MCP_SERVER, 'ADMIN', {
        tools: [
          aSystemTool({ name: 'search', fixed: false, effect: 'UNKNOWN' }),
          aSystemTool({ name: 'create', fixed: false, effect: 'UNKNOWN' }),
          aSystemTool({ name: 'read', fixed: false, effect: 'READ' }),
        ],
        credentials: [aSystemCredential({ status: 'RECONNECT' })],
      });
      expect(words(by('tab-tools'))).toContain('Tools 3');
      for (const id of ['tools', 'accounts']) {
        expect(by(`tab-${id}`)?.querySelector('.text-human'), id).not.toBeNull();
      }
      expect(by('tab-setup')?.querySelector('.text-human')).toBeNull();
    });

    it.each`
      said | changes
      ${2} | ${1}
      ${1} | ${0}
    `(
      'has the list read again when it said $said tools to confirm and 1 is',
      async ({ said, changes }) => {
        await open({ ...AN_MCP_SERVER, toolsToConfirm: said }, 'ADMIN', {
          tools: [aSystemTool({ fixed: false, effect: 'UNKNOWN' })],
        });
        expect(TestBed.inject(ListChanges).count('systems')).toBe(changes);
      },
    );
  });

  describe('how it stands', () => {
    it.each`
      name              | system                                                      | state               | meta
      ${'never tested'} | ${aSystem({ status: 'NEW' })}                               | ${'Not tested yet'} | ${'· Code · api.github.com'}
      ${'reached'}      | ${aSystem({ status: 'OK' })}                                | ${'Reachable'}      | ${'· Code · api.github.com'}
      ${'unreachable'}  | ${aSystem({ status: 'ERROR', lastError: 'Bad gateway' })}   | ${'Unreachable'}    | ${'· Code · api.github.com'}
      ${'paused'}       | ${aSystem({ paused: true })}                                | ${'Paused'}         | ${'· Code · api.github.com'}
      ${'with no bot'}  | ${aNewSlackSystem()}                                        | ${'No bot yet'}     | ${'· Chat · Slack'}
      ${'a webhook'}    | ${aWebhookSystem()}                                         | ${'Secret set'}     | ${'· Webhook · 120 a minute at most'}
      ${'of its level'} | ${aSystem({ status: 'OK', securityLevel: 'CONFIDENTIAL' })} | ${'Reachable'}      | ${'· Code · api.github.com · Confidential'}
    `('says under its name that it is $name', async ({ system, state, meta }) => {
      await open(system);
      expect(words(el().querySelector('app-state'))).toBe(state);
      expect(words(by('system-meta'))).toBe(meta);
    });

    it('says what did not work and what it means, and tests it again', async () => {
      const system = aSystem({
        status: 'ERROR',
        lastError: 'Bad gateway',
        lastTest: {
          at: '2026-12-15T08:12:00Z',
          ok: false,
          withAccount: true,
          error: 'The system answered 502',
          byName: 'Alex Rivera',
        },
      });
      await open(system);
      const note = words(by('system-unreachable-note'));
      expect(note).toContain('GitHub did not answer');
      expect(note).toContain('The last test failed');
      expect(note).toContain('Agents and triggers cannot work with it until it answers.');
      expect(words(by('system-last-error'))).toBe('The system answered 502.');
      expect(buttons()).toEqual(['test-again', 'add-credential']);
      // It is said on the first part only; the others keep what they can do.
      await openTab('repositories');
      expect(by('system-unreachable-note')).toBeNull();
      expect(buttons()).toEqual(['add-repository']);

      await openTab('accounts');
      await click(by('test-again'));
      expect(over('testing')).not.toBeNull();
      http
        .expectOne((r) => r.url === `${API}/${system.id}/test`)
        .flush({ ok: true, withAccount: true, credentialRequired: false, message: 'Reached' });
      await settle();
      await serve(http, routes(aSystem({ status: 'OK' })));
      harness.detectChanges();
      expect(by('system-unreachable-note')).toBeNull();
      expect(words(el().querySelector('app-state'))).toBe('Reachable');
    });

    it.each`
      name                   | system                                                                                                                             | heading                          | means
      ${'an MCP server'}     | ${{ ...AN_MCP_SERVER, status: 'ERROR', lastError: '503', lastTest: { at: '2026-12-15T08:12:00Z', ok: true, withAccount: false } }} | ${'Its tools could not be read'} | ${'The tools stay as they were. Agents may not reach it either.'}
      ${'a chat'}            | ${aSlackSystem({ status: 'ERROR', lastError: 'invalid_auth' })}                                                                    | ${'Its bot does not work'}       | ${'Nobody is answered there until it does.'}
      ${'a personal server'} | ${aPersonalMcpServer({ status: 'ERROR', lastError: '503' })}                                                                       | ${'did not answer'}              | ${'Your conversations cannot work with it until it answers.'}
    `('words a failure of $name for what it is', async ({ system, heading, means }) => {
      await open(system);
      const note = words(by('system-unreachable-note'));
      expect(note).toContain(heading);
      expect(note).toContain(means);
    });

    it('says who paused it and why, and resumes it with its triggers', async () => {
      await open(aSystem({ paused: true }), 'ADMIN', {
        switches: noSwitches({ switches: [aPausedSystem()] }),
      });
      const note = words(by('system-paused-note'));
      expect(note).toContain('Paused by Adam Admin');
      expect(words(by('system-paused-reason'))).toBe('“The app was leaked”');
      expect(note).toContain('its tools are offered to no agent');
      expect(buttons()).toEqual(['resume-system']);

      await click(by('resume-system'));
      expect(words(over('resume-dialog'))).toContain('Review pull requests');
      await click(over('resume-triggers'));
      await click(over('confirm-resume'));
      const req = http.expectOne(`${API}/sys-github/resume`);
      expect(req.request.body).toEqual({ resumeTriggers: false });
      req.flush({ systemId: 'sys-github', triggersResumed: 0, triggersStillPaused: 1 });
      await settle();
      expect(notify.success).toHaveBeenCalledWith('GitHub is resumed', '1 trigger stays paused.');
      await serve(http, routes(aSystem()));
      harness.detectChanges();
      expect(by('system-paused-note')).toBeNull();
    });

    it('tells a member only that it is paused', async () => {
      await open(
        aSystem({ paused: true }),
        'MEMBER',
        {},
        {
          [`GET ${C}/kill-switches`]: { switches: [] },
        },
      );
      expect(words(by('system-paused-note'))).toContain('Paused by an admin');
      expect(by('system-paused-reason')).toBeNull();
      expect(buttons()).toEqual([]);
    });

    it('pauses it from the menu, with a reason, and reads it again', async () => {
      await open(aSystem());
      await menu('pause-system');
      const confirm = over('pause-dialog-confirm') as HTMLButtonElement;
      expect(confirm.disabled).toBe(true);
      typeInto(document.querySelector('#pause-dialog-reason'), 'The app was leaked');
      await click(over('pause-stop-running'));
      await click(confirm);
      const req = http.expectOne(`${API}/sys-github/pause`);
      expect(req.request.body).toEqual({ reason: 'The app was leaked', stopRunning: true });
      req.flush({
        systemId: 'sys-github',
        pausedAt: '2026-10-14T10:00:00Z',
        reason: 'The app was leaked',
        runsCancelled: 1,
        triggersPaused: 0,
      });
      await settle();
      expect(notify.success).toHaveBeenCalledWith('GitHub is paused', '1 turn cancelled.');
      await serve(
        http,
        routes(aSystem({ paused: true }), {
          switches: noSwitches({ switches: [aPausedSystem()] }),
        }),
      );
      harness.detectChanges();
      expect(words(el().querySelector('app-state'))).toBe('Paused');
    });

    it('says that Slack stopped sending events, from the admin’s inbox', async () => {
      const item = INBOX_ITEMS.CHAT_SUBSCRIPTION_SILENT();
      await open(aSlackSystem(), 'ADMIN', {
        inbox: [{ ...item, chat: { ...item.chat!, systemId: IDS.slack } }],
      });
      expect(words(by('chat-silent'))).toContain('Slack stopped sending events');
      expect(words(by('chat-silent'))).toContain('Re-enable event subscriptions');
    });

    it('asks for the bot of a chat that has none', async () => {
      await open(aNewSlackSystem());
      expect(words(by('system-no-bot-note'))).toContain('nobody is answered');
      expect(buttons()).toEqual(['set-bot']);
      await click(by('set-bot'));
      expect(part('setup')?.hidden).toBe(false);
      expect(overlay()?.querySelector('form')).not.toBeNull();
    });
  });

  describe('its test', () => {
    it('opens from the menu, says the outcome and reads the system again', async () => {
      const system = aSystem({ status: 'NEW' });
      await open(system);
      await menu('open-test');
      expect(words(over('system-untested'))).toContain('Not tested yet.');
      await test(system, { login: 'adam', message: 'Reached with your own account' });
      await serve(http, routes(aSystem({ status: 'OK' })));
      harness.detectChanges();
      expect(words(over('test-result'))).toBe(
        'Passed just now Reached with your own account, as adam.',
      );
      expect(over('test-result')?.dataset['ok']).toBe('true');
      expect(words(el().querySelector('app-state'))).toBe('Reachable');
    });

    it.each`
      state                          | lastTest                                                                                               | line
      ${'passed with an account'}    | ${{ ok: true, withAccount: true, byName: 'Alex Rivera' }}                                              | ${/^Passed .+, by Alex Rivera\. With their own account\.$/}
      ${'passed without one'}        | ${{ ok: true, withAccount: false }}                                                                    | ${/^Passed [^.]+\. Without an account\.$/}
      ${'passed with the company’s'} | ${{ ok: true, withAccount: true, byName: 'Alex Rivera', credentialId: 'c', credentialName: 'CI bot' }} | ${/^Passed .+, by Alex Rivera\. With the account CI bot\.$/}
    `('says in its panel that the stored last test $state', async ({ lastTest, line }) => {
      await open(aSystem({ status: 'OK', lastTest: { at: '2026-12-15T08:12:00Z', ...lastTest } }));
      await menu('open-test');
      expect(words(over('system-last-test'))).toMatch(line);
    });

    it('tests with the account the admin picks when the company has several', async () => {
      const system = aSystem({ status: 'NEW' });
      await open(system, 'ADMIN', {
        credentials: [
          aSystemCredential(),
          aSystemCredential({ id: 'cred-ci', name: 'CI bot', login: 'ci-bot', grants: [] }),
        ],
      });
      await menu('open-test');
      const select = document.querySelector<HTMLSelectElement>('select#test-credential')!;
      expect([...select.options].map((o) => words(o))).toEqual([
        'The usual account',
        'svc-reader',
        'CI bot',
      ]);
      select.value = 'cred-ci';
      select.dispatchEvent(new Event('change'));
      await settle();
      await click(over('test-system'));
      const req = http.expectOne((r) => r.url === `${API}/${system.id}/test`);
      expect(req.request.params.get('credentialId')).toBe('cred-ci');
      req.flush({
        ok: true,
        withAccount: true,
        credentialRequired: false,
        credentialId: 'cred-ci',
        credentialName: 'CI bot',
        login: 'ci-bot',
        message: 'Reached with the account',
      });
      await settle();
      await serve(http, routes(aSystem({ status: 'OK' })));
      expect(words(over('test-result'))).toContain('Reached with the account CI bot, as ci-bot.');
    });

    it.each`
      asked    | offers
      ${true}  | ${true}
      ${false} | ${false}
    `(
      'offers to add an account where a test without one was asked for it: $asked',
      async ({ asked, offers }) => {
        const system = { ...AN_MCP_SERVER, status: 'NEW' as const };
        await open(system, 'ADMIN', { credentials: [] });
        await menu('open-test');
        await test(system, {
          withAccount: false,
          credentialRequired: asked,
          message: 'It answers',
        });
        await serve(http, routes({ ...system, status: 'OK' }, { credentials: [] }));
        harness.detectChanges();
        expect(words(over('test-result'))).toContain('It answers. Tested without an account');
        expect(!!over('test-add-account')).toBe(offers);
        if (!offers) return;
        await click(over('test-add-account'));
        expect(part('accounts')?.hidden).toBe(false);
        expect(document.querySelector('#credential-name')).not.toBeNull();
      },
    );

    it('says why a test was refused, such as a system paused meanwhile', async () => {
      const system = aSystem();
      await open(system);
      await menu('open-test');
      await click(over('test-system'));
      http
        .expectOne(`${API}/${system.id}/test`)
        .flush(problem(409, 'SYSTEM_PAUSED'), { status: 409, statusText: 'Conflict' });
      await settle();
      expect(words(over('system-test'))).toContain('An admin paused this system');
    });

    it.each`
      name            | system                       | tests
      ${'GitHub'}     | ${aSystem()}                 | ${'Test'}
      ${'a feed'}     | ${aFeedSystem()}             | ${'Read it now'}
      ${'a webhook'}  | ${aWebhookSystem()}          | ${null}
      ${'a git host'} | ${A_GIT_HOST}                | ${null}
      ${'a paused'}   | ${aSystem({ paused: true })} | ${null}
    `('offers $name the test "$tests"', async ({ system, tests }) => {
      await open(system);
      await click(by('system-menu'));
      if (tests) expect(words(over('open-test'))).toContain(tests);
      else expect(over('open-test')).toBeNull();
    });
  });

  describe('what it is', () => {
    it('says at the side where it is, its level, how it was tested and what uses it', async () => {
      await open(
        aSystem({
          status: 'OK',
          agents: 3,
          pollIntervalSeconds: 300,
          lastTest: {
            at: '2026-12-15T08:12:00Z',
            ok: true,
            withAccount: true,
            byName: 'Alex Rivera',
          },
        }),
        'ADMIN',
        { triggers: [aTriggerSummary(), aTriggerSummary({ id: 't2' })] },
      );
      const facts = Object.fromEntries(
        [...el().querySelectorAll<HTMLElement>('app-system-about [data-fact]')].map((fact) => [
          fact.dataset['fact'],
          words(fact.querySelector('dd')),
        ]),
      );
      expect(facts).toMatchObject({
        Address: 'https://api.github.com',
        'Security level': 'Standard',
        'In a run its tools are named': 'github_…',
        'Checked for changes': 'Every 5 minutes',
        Agents: '3 agents',
        Triggers: '2 triggers',
      });
      expect(facts['Tested']).toMatch(/^Passed .+, by Alex Rivera Test$/);

      await click(by('about-triggers'));
      expect(url()).toBe('/c/c1/systems/sys-github?tab=triggers');
      expect(words(overlay())).toContain('Triggers on GitHub');
    });

    it('says the same on its Setup, for a phone', async () => {
      await open(aSystem({ agents: 1, pollIntervalSeconds: 60 }), 'ADMIN', {
        at: '?tab=setup',
        rem: 24,
      });
      expect(el().querySelector('app-system-about')).toBeNull();
      expect(words(by('setup-address'))).toContain('https://api.github.com');
      expect(words(by('setup-level'))).toContain('Standard: any model may see it');
      expect(words(by('setup-interval'))).toContain('Every minute, for its triggers');
      expect(words(by('setup-agents'))).toContain('1 agent uses it');
      expect(words(by('setup-triggers'))).toContain('None yet');
      expect(words(by('setup-connection'))).toContain('Connection');
    });

    const said =
      'what they pass to its tools, which can include what they read elsewhere in the conversation.';

    it.each`
      name                         | system                                      | sentence
      ${'GitHub'}                  | ${aSystem()}                                | ${`Agents send this system ${said}`}
      ${'an MCP server elsewhere'} | ${AN_MCP_SERVER}                            | ${`Agents send this system (a third-party server) ${said}`}
      ${'an internal MCP server'}  | ${{ ...AN_MCP_SERVER, internalHost: true }} | ${`Agents send this system ${said}`}
      ${'a git host'}              | ${A_GIT_HOST}                               | ${null}
      ${'a webhook'}               | ${aWebhookSystem()}                         | ${null}
      ${'a feed'}                  | ${aFeedSystem()}                            | ${null}
    `('says on the Setup of $name what agents send it', async ({ system, sentence }) => {
      await open(system, 'ADMIN', { at: '?tab=setup' });
      expect(by('system-receives-data') ? words(by('system-receives-data')) : null).toBe(sentence);
    });

    it.each`
      declared | shown
      ${true}  | ${'Through Office (OpenVPN)'}
      ${false} | ${'Through office, which the deployment no longer declares: nothing is sent'}
    `(
      'names the network it is reached through (declared: $declared)',
      async ({ declared, shown }) => {
        await open(
          {
            ...AN_MCP_SERVER,
            network: { key: 'office', name: declared ? 'Office (OpenVPN)' : null, declared },
          },
          'ADMIN',
          { at: '?tab=setup' },
        );
        expect(words(by('setup-network'))).toContain(shown);
      },
    );

    it('draws a feed: how it is read, a read that failed, and its items', async () => {
      const feed = {
        reading: true,
        failures: 2,
        items: 40,
        lastReadAt: '2026-12-16T09:00:00Z',
        lastError: 'The feed answered 503',
        lastErrorAt: '2026-12-16T09:05:00Z',
      };
      await open(aFeedSystem(), 'ADMIN', { deliveries: { items: [], nextCursor: null, feed } });
      expect(words(el().querySelector('app-state'))).toBe('Last read failed');
      const note = words(by('system-unreachable-note'));
      expect(note).toContain('Its last read failed');
      expect(note).toContain('2 reads in a row failed');
      expect(words(by('system-last-error'))).toBe('The feed answered 503');
      // The page reads it again from its items.
      expect(buttons()).toEqual([]);
      await click(by('deliveries-reload'));
      http
        .expectOne((r) => r.url === `${API}/${IDS.hook}/test`)
        .flush({ ok: true, withAccount: false, credentialRequired: false, message: '40 items.' });
      await settle();
      await serve(
        http,
        routes(aFeedSystem(), {
          deliveries: {
            items: [aWebhookDelivery({ body: { title: 'CVE-2026-1' } })],
            nextCursor: null,
            feed: { ...feed, failures: 0, lastError: null, lastErrorAt: null },
          },
        }),
      );
      harness.detectChanges();
      expect(words(over('test-result'))).toContain('40 items.');
      expect(by('system-unreachable-note')).toBeNull();
      expect(words(by('delivery'))).toContain('CVE-2026-1');
    });

    it('counts a webhook’s last 7 days, all of them', async () => {
      await open(aWebhookSystem(), 'ADMIN', {
        deliveries: {
          items: [aWebhookDelivery()],
          nextCursor: 'more',
          lastSevenDays: { since: '2026-10-08T08:00:00Z', deliveries: 312, failed: 2, refused: 4 },
        },
      });
      expect(tabs()[0]).toBe('Deliveries 312');
      expect(words(by('deliveries-week'))).toBe('312 in 7 days, 2 not mapped, 4 refused');
    });

    it('tries and saves the mapping with the page’s buttons', async () => {
      await open(aWebhookSystem(), 'ADMIN', { at: '?tab=mapping' });
      expect(buttons()).toEqual(['mapping-try-open', 'mapping-save']);
      const save = by('mapping-save') as HTMLButtonElement;
      expect(save.disabled).toBe(true);
      expect(save.getAttribute('form')).toBe('mapping-form');
      typeInto(el().querySelector('#mapping-text'), '/comment/body');
      await settle();
      expect(save.disabled).toBe(false);
      el()
        .querySelector('#mapping-form')!
        .dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      await settle();
      const base = aWebhookSystem();
      const req = http.expectOne({ method: 'PATCH', url: `${API}/${base.id}` });
      req.flush({
        ...base,
        webhook: { ...base.webhook!, mapping: req.request.body.webhook.mapping },
      });
      await settle();
      harness.detectChanges();
      expect(save.disabled).toBe(true);
      expect(notify.success).toHaveBeenCalledExactlyOnceWith('The mapping is saved');
      // The try starts from the last delivery.
      await click(by('mapping-try-open'));
      expect(document.querySelector<HTMLTextAreaElement>('#mapping-sample')!.value).toContain(
        'Disk full',
      );
    });
  });

  describe('what can be done', () => {
    it.each`
      tab               | adds
      ${'accounts'}     | ${['add-credential']}
      ${'repositories'} | ${['add-repository']}
      ${'tools'}        | ${[]}
      ${'setup'}        | ${[]}
    `('adds to the open part: $tab', async ({ tab, adds }) => {
      await open(aSystem(), 'ADMIN', { at: `?tab=${tab}` });
      expect(buttons()).toEqual(adds);
    });

    it('opens the form that changes it, and says it is saved once', async () => {
      await open(aSystem());
      await menu('edit-system');
      typeInto(document.querySelector('#system-name'), 'GitHub of Acme');
      document
        .querySelector('.cdk-overlay-container form')!
        .dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      await settle();
      http
        .expectOne({ method: 'PATCH', url: `${API}/sys-github` })
        .flush(aSystem({ name: 'GitHub of Acme' }));
      await settle();
      harness.detectChanges();
      expect(words(el().querySelector('h1'))).toBe('GitHub of Acme');
      expect(notify.success).toHaveBeenCalledExactlyOnceWith('GitHub of Acme is saved');
    });

    it('removes it, saying what stops, and goes back to the list', async () => {
      const system = aSystem();
      await open(system);
      await menu('delete-system');
      const effects = words(over('remove-effects'));
      expect(effects).toContain('and the company’s one with what it is lent to');
      expect(effects).toContain('Agents lose its 1 repository and its 1 tool.');
      expect(effects).toContain('No trigger watches it, so none is deleted.');
      await click(over('confirm-delete-system'));
      http.expectOne((r) => r.url === `${API}/${system.id}` && r.method === 'DELETE').flush(null);
      await settle();
      expect(url()).toBe('/c/c1/systems');
      expect(notify.success).toHaveBeenCalledWith('GitHub is removed');
    });

    it('counts the triggers its removal deletes', async () => {
      await open(aJiraSystem(), 'ADMIN', {
        triggers: [aTriggerSummary(), aTriggerSummary({ id: 't2', name: 'Triage new issues' })],
      });
      await menu('delete-system');
      expect(words(over('remove-effects'))).toContain(
        'The 2 triggers that watch it are deleted; their conversations end, readable in the app.',
      );
    });
  });

  describe('for a member', () => {
    it('shows their own MCP server, theirs to manage, with the way back to their accounts', async () => {
      await open(aPersonalMcpServer(), 'MEMBER');
      expect(words(by('system-personal'))).toContain('it acts for you only');
      expect(words(el().querySelector('app-system-about'))).toContain('Security level');
      expect(by('page-back')?.getAttribute('href')).toBe('/c/c1/accounts');
      expect(by('system-credentials')).toBeNull();
      await click(by('system-menu'));
      // Only an admin pauses, and only a company system.
      expect(over('pause-system')).toBeNull();
      for (const id of ['open-test', 'edit-system', 'delete-system']) {
        expect(over(id), id).not.toBeNull();
      }
    });

    it('shows a company system to read', async () => {
      await open(aSystem({ app: null }), 'MEMBER');
      expect(tabs()).toEqual(['Tools 1', 'Repositories 1', 'Setup']);
      expect(by('system-menu')).toBeNull();
      expect(buttons()).toEqual([]);
      expect(by('about-change')).toBeNull();
      await openTab('repositories');
      expect(buttons()).toEqual([]);
    });
  });

  it('closes the tool that was open when another system opens', async () => {
    await open(aSystem(), 'ADMIN', { at: '?tab=tools' });
    await click(part('tools')!.querySelector<HTMLElement>('[data-effect] button'));
    expect(over('tool-dialog')).not.toBeNull();
    const other = aSystem({ id: 'sys-other', name: 'GitHub two' });
    await harness.navigateByUrl('/c/c1/systems/sys-other?tab=tools');
    await settle();
    await serve(http, routes(other));
    harness.detectChanges();
    expect(words(el().querySelector('h1'))).toBe('GitHub two');
    // It has a tool of the same name.
    expect(part('tools')!.querySelector('[data-effect]')).not.toBeNull();
    expect(over('tool-dialog')).toBeNull();
  });

  it('is the not-found page and nothing more for a system the server does not show', async () => {
    await open(
      aSystem({ id: 'sys-gone' }),
      'ADMIN',
      {},
      {
        [`GET ${API}/sys-gone`]: new Refuse(404, 'NOT_FOUND'),
      },
    );
    expect(words(el())).toContain('Page not found');
    expect(by('page-back')).toBeNull();
    expect(by('system-menu')).toBeNull();
  });
});
