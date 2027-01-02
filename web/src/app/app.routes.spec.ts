import { TestBed } from '@angular/core/testing';
import {
  provideRouter,
  Router,
  type UrlMatcher,
  UrlSegment,
  withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { CurrentUser, Role } from './api/generated/models';
import { agentMatcher, companyRoutes, routes, skillMatcher } from './app.routes';
import {
  companyAdminGuard,
  companyMemberGuard,
  companySpendGuard,
  companySystemsGuard,
  companyWorkerGuard,
} from './core/company-guards';
import { phoneGuard } from './core/media-query';
import { Session } from './core/session';
import { chatLinkGuard } from './pages/link/chat-link-token';
import { aCurrentUser, aMembership } from './testing/fixtures';
import { fakeScreen, provideTestHttp } from './testing/test-helpers';

/**
 * The pages of the plan's §3 to §5 under `/c/:companyId`, and who reaches each: every member
 * (`member`), every member but a Viewer, who never works (`worker`, ADR-0077), or OWNER and ADMIN
 * (`spend` sends everyone else to a page of their own).
 */
const PLAN: readonly [path: string, who: 'everyone' | 'member' | 'worker' | 'admin' | 'spend'][] = [
  ['inbox', 'everyone'],
  ['conversations', 'everyone'],
  ['conversations/new', 'worker'],
  ['runs/:runId', 'everyone'],
  ['agents', 'everyone'],
  ['agents/new', 'worker'],
  ['agents/templates', 'worker'],
  ['agents/:agentId/edit', 'everyone'],
  ['agents/:agentId/tests', 'everyone'],
  ['skills', 'everyone'],
  ['triggers', 'everyone'],
  ['triggers/new', 'worker'],
  ['triggers/:triggerId/edit', 'everyone'],
  ['accounts', 'worker'],
  ['accounts/spend', 'everyone'],
  ['systems/new', 'admin'],
  ['service-identities', 'admin'],
  ['spend', 'spend'],
  ['budgets', 'admin'],
  ['models', 'admin'],
  ['runner-hosts', 'admin'],
  ['members', 'admin'],
  ['groups', 'admin'],
  ['left', 'admin'],
  ['audit', 'admin'],
  ['findings', 'admin'],
  ['findings/:findingId', 'admin'],
  ['settings', 'admin'],
];

const route = (path: string) => companyRoutes.find((r) => r.path === path);

/** Every page by its whole path, one inside a list by the list's guards and its own. */
const pages = new Map(
  companyRoutes.flatMap((r) => [
    [r.path, r.canActivate ?? []] as const,
    ...(r.children ?? []).map(
      (child) =>
        [
          `${r.path}/${child.path}`,
          [...(r.canActivate ?? []), ...(child.canActivate ?? [])],
        ] as const,
    ),
  ]),
);

/** What a matcher reads from a path under its list; null where the path is not of it. */
function parts(matcher: UrlMatcher, path: string) {
  const segments = path.split('/').map((s) => new UrlSegment(s, {}));
  const found = matcher(segments, null!, null!)?.posParams;
  return found && Object.fromEntries(Object.entries(found).map(([k, v]) => [k, v.path]));
}

describe('the routes of the plan (§3 to §5)', () => {
  it.each(PLAN)('routes %s, guarded for %s', (path, who) => {
    const guards = pages.get(path) ?? [];
    expect(pages.has(path), path).toBe(true);
    expect(guards.includes(companyAdminGuard)).toBe(who === 'admin');
    expect(guards.includes(companyMemberGuard)).toBe(who === 'member');
    expect(guards.includes(companyWorkerGuard)).toBe(who === 'worker');
    expect(guards.includes(companySpendGuard)).toBe(who === 'spend');
  });

  it.each([
    // A new one and a run are read over the list too, the new one before the list takes its word for an id.
    ['conversations', ['new', ':conversationId', ':conversationId/runs/:runId']],
    ['models', ['gateway']],
    ['members', [':userId']],
    ['groups', [':groupId']],
    ['left', [':principalId']],
  ])(
    'opens what is of %s inside the list, which stays while it is open (ADR-0145)',
    (path, children) => {
      const list = route(path);
      expect(list?.data?.['screen']).toBe('list');
      expect(list?.children?.map((r) => r.path)).toEqual(children);
      for (const page of list?.children ?? []) expect(page.data?.['screen']).toBe('page');
      expect(list?.children?.find((r) => r.path === children.at(-1))?.canActivate).toBeUndefined();
    },
  );

  it.each([
    ['triggers', ':triggerId', ['new', ':triggerId/edit'], []],
    // Whoever has an MCP server of their own reaches its page, without the company's list.
    ['systems', ':systemId', ['new'], [companySystemsGuard]],
    ['service-identities', ':principalId', [], [companyAdminGuard]],
    ['runner-hosts', ':hostId', [], [companyAdminGuard]],
  ])('opens one of %s inside the list (ADR-0146)', (path, page, own, guards) => {
    const list = route(path);
    expect(list?.data?.['screen']).toBe('list');
    expect(list?.canActivate ?? []).toEqual(guards);
    expect(list?.children?.map((r) => [r.path, r.data?.['screen']])).toEqual([[page, 'page']]);
    // What is no page beside the list comes before the list takes what follows it.
    const paths = companyRoutes.map((r) => r.path);
    for (const before of own) {
      expect(paths.indexOf(`${path}/${before}`), before).toBeGreaterThan(-1);
      expect(paths.indexOf(`${path}/${before}`), before).toBeLessThan(paths.indexOf(path));
    }
  });

  it('opens an agent and each of its parts inside the list, in one route (ADR-0146)', () => {
    const list = route('agents');
    expect(list?.data?.['screen']).toBe('list');
    expect(list?.children?.map((r) => [r.matcher, r.data?.['screen']])).toEqual([
      [agentMatcher, 'page'],
    ]);
    const paths = companyRoutes.map((r) => r.path);
    for (const own of ['new', 'templates', ':agentId/edit', ':agentId/tests']) {
      expect(paths.indexOf(`agents/${own}`), own).toBeLessThan(paths.indexOf('agents'));
    }

    const match = (path: string) => parts(agentMatcher, path);
    expect(match('a1')).toEqual({ agentId: 'a1' });
    expect(match('a1/access')).toEqual({ agentId: 'a1', part: 'access' });
    expect(match('a1/settings/model')).toEqual({
      agentId: 'a1',
      part: 'settings',
      setting: 'model',
    });
    for (const unknown of ['a1/nothing', 'a1/access/more', 'a1/settings/model/more']) {
      expect(match(unknown), unknown).toBeUndefined();
    }
  });

  it('opens a skill, each of its versions and a new one inside the library', () => {
    const list = route('skills');
    expect(list?.data?.['screen']).toBe('list');
    expect(list?.children?.map((r) => [r.path, r.matcher, r.data?.['screen']])).toEqual([
      ['new', undefined, 'page'],
      [undefined, skillMatcher, 'page'],
    ]);
    // A Viewer reads skills, and makes none (ADR-0077).
    expect(list?.children?.map((r) => r.canActivate)).toEqual([[companyWorkerGuard], undefined]);

    const match = (path: string) => parts(skillMatcher, path);
    expect(match('s1')).toEqual({ skillId: 's1' });
    expect(match('s1/new-version')).toEqual({ skillId: 's1', part: 'new-version' });
    expect(match('s1/versions/3')).toEqual({ skillId: 's1', part: 'versions', version: '3' });
    expect(match('s1/sharing/3')).toBeUndefined();
  });

  it('builds the trigger pages (W5)', () => {
    for (const path of ['triggers', 'triggers/new', 'triggers/:triggerId/edit']) {
      expect(route(path)?.data?.['page'], path).toBeUndefined();
      expect(route(path)?.loadComponent, path).toBeDefined();
    }
  });

  it('opens the chat sign-in link outside the shell, behind its own guard', () => {
    const link = routes.find((r) => r.path === 'link/:companyId');
    expect(link?.canActivate).toEqual([chatLinkGuard]);
    const shell = routes.find((r) => r.path === '' && r.children);
    expect(shell?.children?.some((r) => r.path?.startsWith('link'))).toBe(false);
  });

  it('serves the Outlook add-in outside the shell and without a session (ADR-0074)', () => {
    for (const path of ['outlook/callback', 'outlook/:companyId']) {
      const page = routes.find((r) => r.path === path);
      expect(page?.loadComponent, path).toBeDefined();
      expect(page?.canActivate, path).toBeUndefined();
    }
    // The callback first, so that it is never read as a company.
    const paths = routes.map((r) => r.path);
    expect(paths.indexOf('outlook/callback')).toBeLessThan(paths.indexOf('outlook/:companyId'));
    const shell = routes.find((r) => r.path === '' && r.children);
    expect(shell?.children?.some((r) => r.path?.startsWith('outlook'))).toBe(false);
  });

  it('opens each section of the settings inside their list (ADR-0146)', () => {
    const settings = route('settings');
    expect(settings?.data?.['screen']).toBe('list');
    const sections = settings!.children!.filter((r) => r.path !== '**');
    expect(sections.map((r) => [r.path, r.title])).toEqual([
      ['general', 'General settings'],
      ['licence', 'Licence'],
      ['sign-in', 'Sign-in'],
      ['sign-in/scim', 'SCIM'],
      ['sign-in/providers/:providerId', 'Identity provider'],
      ['members', 'What members may use'],
      ['access-reviews', 'Access reviews'],
      ['assistant', 'Setup assistant settings'],
      ['memory', 'Memory settings'],
      ['notifications', 'Notification settings'],
      ['limits', 'Chats and webhooks'],
      ['ai-apps', 'AI apps'],
      ['mail', 'Mail add-ins'],
      ['secrets', 'Secrets'],
      ['retention', 'Retention'],
    ]);
    expect(sections.every((r) => r.data?.['screen'] === 'page')).toBe(true);
  });

  it('begins the instance with the list of its pages on a phone alone', () => {
    const shell = routes.find((r) => r.path === '' && r.children);
    const [home, first] = shell!.children!.find((r) => r.path === 'admin')!.children!;
    expect(home.canMatch).toEqual([phoneGuard]);
    expect(first.redirectTo).toBe('users');
    const matches = (rem: number) => {
      fakeScreen(rem);
      return TestBed.runInInjectionContext(() => phoneGuard({}, [], {} as never));
    };
    expect([matches(24), matches(64)]).toEqual([true, false]);
    vi.unstubAllGlobals();
  });

  it('keeps no page of the removed domain', () => {
    for (const path of ['work', 'connections', 'credentials', 'runners', 'secrets', 'retention']) {
      expect(route(path)?.loadComponent, path).toBeUndefined();
      expect(route(path)?.redirectTo, path).toBeDefined();
    }
  });
});

describe('navigating the company', () => {
  async function harness(role: Role | null, instanceAdmin = false) {
    const user: CurrentUser = aCurrentUser({
      instanceAdmin,
      memberships: role ? [aMembership(role)] : [],
    });
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [{ path: 'c/:companyId', children: companyRoutes }],
          withComponentInputBinding(),
        ),
        ...provideTestHttp(),
      ],
    });
    TestBed.inject(Session).setUser(user);
    return RouterTestingHarness.create();
  }

  it.each([
    ['/c/c1/inbox', 'Inbox'],
    ['/c/c1/conversations', 'Conversations'],
    ['/c/c1/agents/a1/settings', 'Agent'],
    ['/c/c1/triggers/new', 'New trigger'],
    ['/c/c1/accounts?tab=budget', 'You'],
  ])('opens %s for a member', async (url, title) => {
    const h = await harness('MEMBER');
    await h.navigateByUrl(url);
    expect(h.routeNativeElement?.querySelector('h1')?.textContent?.trim()).toBe(title);
  });

  it('sends a member from the company’s setup to the inbox', async () => {
    const h = await harness('MEMBER');
    await h.navigateByUrl('/c/c1/systems');
    expect(TestBed.inject(Router).url).toBe('/c/c1/inbox');
  });

  it('sends a Viewer from settings of an agent to the inbox, and lets them read the agent', async () => {
    const h = await harness('VIEWER');
    await h.navigateByUrl('/c/c1/agents/a1/settings/model');
    expect(TestBed.inject(Router).url).toBe('/c/c1/inbox');
    await h.navigateByUrl('/c/c1/agents/a1/access');
    expect(TestBed.inject(Router).url).toBe('/c/c1/agents/a1/access');
  });

  it('opens the setup for an admin, and keeps an instance admin off Accounts', async () => {
    const admin = await harness('ADMIN');
    await admin.navigateByUrl('/c/c1/service-identities');
    expect(admin.routeNativeElement?.querySelector('h1')?.textContent?.trim()).toBe('Systems');

    TestBed.resetTestingModule();
    const instanceAdmin = await harness(null, true);
    await instanceAdmin.navigateByUrl('/c/c1/accounts');
    expect(TestBed.inject(Router).url).toBe('/c/c1/inbox');
  });

  it.each([
    ['secrets', 'settings/secrets'],
    ['retention', 'settings/retention'],
    ['credentials', 'models'],
    ['members?tab=groups', 'groups'],
    ['members/departures/p1', 'left/p1'],
    ['model-access', 'models/gateway'],
    ['model-access?tab=gateway', 'models/gateway'],
    ['model-access?tab=budgets', 'budgets'],
    ['model-access?tab=defaults', 'budgets?open=default'],
    ['model-access?tab=prices', 'models'],
    ['model-access?tab=hosting', 'models'],
    ['model-access?tab=spend', 'spend'],
  ])('sends %s of before to %s', async (before, now) => {
    const h = await harness('OWNER');
    await h.navigateByUrl(`/c/c1/${before}`);
    expect(TestBed.inject(Router).url).toBe(`/c/c1/${now}`);
  });

  it('sends a member from the company’s spend to their own', async () => {
    const h = await harness('MEMBER');
    await h.navigateByUrl('/c/c1/spend');
    expect(TestBed.inject(Router).url).toBe('/c/c1/accounts/spend');
  });
});
