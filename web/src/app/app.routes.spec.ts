import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { CurrentUser, Role } from './api/generated/models';
import { companyRoutes, routes } from './app.routes';
import {
  companyAdminGuard,
  companyMemberGuard,
  companySpendGuard,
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
  ['agents/:agentId', 'everyone'],
  ['agents/:agentId/edit', 'everyone'],
  ['agents/:agentId/settings', 'worker'],
  ['skills', 'everyone'],
  ['skills/new', 'worker'],
  ['skills/:skillId', 'everyone'],
  ['triggers', 'everyone'],
  ['triggers/new', 'worker'],
  ['triggers/:triggerId', 'everyone'],
  ['triggers/:triggerId/edit', 'everyone'],
  ['accounts', 'worker'],
  ['accounts/spend', 'everyone'],
  ['systems', 'admin'],
  ['systems/:systemId', 'everyone'],
  ['service-identities', 'admin'],
  ['service-identities/:principalId', 'admin'],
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

describe('the routes of the plan (§3 to §5)', () => {
  it.each(PLAN)('routes %s, guarded for %s', (path, who) => {
    const r = route(path);
    expect(r, path).toBeDefined();
    const guards = r?.canActivate ?? [];
    expect(guards.includes(companyAdminGuard)).toBe(who === 'admin');
    expect(guards.includes(companyMemberGuard)).toBe(who === 'member');
    expect(guards.includes(companyWorkerGuard)).toBe(who === 'worker');
    expect(guards.includes(companySpendGuard)).toBe(who === 'spend');
  });

  it.each([
    ['conversations', ':conversationId'],
    ['models', 'gateway'],
    ['members', ':userId'],
    ['groups', ':groupId'],
    ['left', ':principalId'],
  ])('opens %s/%s inside the list, which stays while it is open (ADR-0145)', (path, child) => {
    const list = route(path);
    expect(list?.data?.['screen']).toBe('list');
    expect(list?.children?.map((r) => r.path)).toEqual([child]);
    expect(list?.children?.[0].data?.['screen']).toBe('page');
    expect(list?.children?.[0].canActivate).toBeUndefined();
  });

  it('takes "New conversation" for a page of its own', () => {
    // Before the list takes what follows it.
    const paths = companyRoutes.map((r) => r.path);
    expect(paths.indexOf('conversations/new')).toBeLessThan(paths.indexOf('conversations'));
  });

  it('builds the trigger pages (W5)', () => {
    for (const path of [
      'triggers',
      'triggers/new',
      'triggers/:triggerId',
      'triggers/:triggerId/edit',
    ]) {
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
    ['/c/c1/agents/a1/settings', 'My settings'],
    ['/c/c1/triggers/new', 'New trigger'],
    ['/c/c1/accounts?tab=budget', 'Accounts'],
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

  it('opens the setup for an admin, and keeps an instance admin off Accounts', async () => {
    const admin = await harness('ADMIN');
    await admin.navigateByUrl('/c/c1/service-identities');
    expect(admin.routeNativeElement?.querySelector('h1')?.textContent?.trim()).toBe(
      'Service accounts',
    );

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
