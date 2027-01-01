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
  companySystemsGuard,
  companyWorkerGuard,
} from './core/company-guards';
import { Session } from './core/session';
import { chatLinkGuard } from './pages/link/chat-link-token';
import { aCurrentUser, aMembership } from './testing/fixtures';
import { provideTestHttp } from './testing/test-helpers';

/**
 * The pages of the plan's §3 to §5 under `/c/:companyId`, and who reaches each: every member
 * (`member`), every member but a Viewer, who never works (`worker`, ADR-0077), or OWNER and ADMIN.
 */
const PLAN: readonly [path: string, who: 'everyone' | 'member' | 'worker' | 'admin'][] = [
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
  ['systems/new', 'admin'],
  ['service-identities', 'admin'],
  ['model-access', 'admin'],
  ['runner-hosts', 'admin'],
  ['members', 'admin'],
  ['audit', 'admin'],
  ['findings', 'admin'],
  ['findings/:findingId', 'admin'],
  ['settings', 'admin'],
];

const route = (path: string) => companyRoutes.find((r) => r.path === path);

/** What a matcher reads from a path under its list; null where the path is not of it. */
function parts(matcher: UrlMatcher, path: string) {
  const segments = path.split('/').map((s) => new UrlSegment(s, {}));
  const found = matcher(segments, null!, null!)?.posParams;
  return found && Object.fromEntries(Object.entries(found).map(([k, v]) => [k, v.path]));
}

describe('the routes of the plan (§3 to §5)', () => {
  it.each(PLAN)('routes %s, guarded for %s', (path, who) => {
    const r = route(path);
    expect(r, path).toBeDefined();
    const guards = r?.canActivate ?? [];
    expect(guards.includes(companyAdminGuard)).toBe(who === 'admin');
    expect(guards.includes(companyMemberGuard)).toBe(who === 'member');
    expect(guards.includes(companyWorkerGuard)).toBe(who === 'worker');
  });

  it('opens a conversation inside the list, which stays while it is open (ADR-0145)', () => {
    const list = route('conversations');
    expect(list?.data?.['screen']).toBe('list');
    expect(list?.children?.map((r) => r.path)).toEqual([':conversationId']);
    expect(list?.children?.[0].data?.['screen']).toBe('page');
    expect(list?.children?.[0].canActivate).toBeUndefined();
    // "New conversation" is a page of its own, before the list takes what follows it.
    const paths = companyRoutes.map((r) => r.path);
    expect(paths.indexOf('conversations/new')).toBeLessThan(paths.indexOf('conversations'));
  });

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

  it('splits the settings into their sections, one a page', () => {
    const settings = route('settings');
    expect(settings?.children?.map((c) => [c.path, c.title])).toEqual([
      ['', 'Settings'],
      ['limits', 'Chats and webhooks'],
      ['memory', 'Memory settings'],
      ['assistant', 'Setup assistant settings'],
      ['notifications', 'Notification settings'],
      ['ai-apps', 'AI apps'],
      ['secrets', 'Secrets'],
      ['sign-in', 'Sign-in'],
      ['licence', 'Licence'],
      ['**', undefined],
    ]);
  });

  it('keeps no page of the removed domain', () => {
    for (const path of ['work', 'connections', 'credentials', 'runners', 'groups', 'secrets']) {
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

  it('sends the paths of before to their pages of now', async () => {
    const h = await harness('OWNER');
    await h.navigateByUrl('/c/c1/groups');
    expect(TestBed.inject(Router).url).toBe('/c/c1/members?tab=groups');
  });

  it('sends the secrets of before to the settings’ Secrets section', async () => {
    const h = await harness('OWNER');
    await h.navigateByUrl('/c/c1/secrets');
    expect(TestBed.inject(Router).url).toBe('/c/c1/settings/secrets');
  });
});
