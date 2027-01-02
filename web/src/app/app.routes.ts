import { inject } from '@angular/core';
import {
  type CanActivateFn,
  type Params,
  Router,
  type Routes,
  type UrlMatcher,
  type UrlMatchResult,
  type UrlSegment,
} from '@angular/router';
import { adminGuard, authGuard, guestGuard } from './core/auth.guard';
import {
  companyAdminGuard,
  companySpendGuard,
  companySystemsGuard,
  companyWorkerGuard,
} from './core/company-guards';
import { phoneGuard } from './core/media-query';
import { homeRedirectGuard } from './pages/home/home-redirect.guard';
import { chatLinkGuard } from './pages/link/chat-link-token';
import { gmailLinkGuard } from './pages/link/gmail-link-token';

/**
 * `drafts` and `drafts/:draftId` as one route, so that the page and what it read stay while the person
 * goes from one draft to the next (ADR-0132).
 */
export function draftsMatcher(segments: UrlSegment[]): UrlMatchResult | null {
  const [page, draftId, ...more] = segments;
  if (page?.path !== 'drafts' || more.length > 0) return null;
  return { consumed: segments, posParams: draftId ? { draftId } : {} };
}

/** The page that holds what a section of Model access did, before ADR-0146 split it. */
function modelAccessPage(params: Params, query: Params): string {
  const pages: Record<string, string> = {
    budgets: 'budgets',
    defaults: 'budgets?open=default',
    prices: 'models',
    hosting: 'models',
    spend: 'spend',
  };
  return `/c/${params['companyId']}/${pages[query['tab']] ?? 'models/gateway'}`;
}

/** The Groups tab of Members, before ADR-0146 gave the groups a page. */
const groupsTabGuard: CanActivateFn = (route) =>
  route.queryParamMap.get('tab') === 'groups'
    ? inject(Router).createUrlTree(['/c', route.paramMap.get('companyId'), 'groups'])
    : true;

/**
 * A page under its list with the part of it that shows, in one route, so that the page stays when
 * the reader goes from one part to another: `:{id}`, `:{id}/{part}`, and for the parts that name a
 * parameter also `:{id}/{part}/:{parameter}`.
 */
function partsMatcher(id: string, parts: Readonly<Record<string, string | null>>): UrlMatcher {
  return (segments) => {
    const [thing, part, more, ...rest] = segments;
    if (!thing || rest.length > 0 || (part && !(part.path in parts))) return null;
    const detail = part && parts[part.path];
    if (more && !detail) return null;
    return {
      consumed: segments,
      posParams: {
        [id]: thing,
        ...(part ? { part } : {}),
        ...(more && detail ? { [detail]: more } : {}),
      },
    };
  };
}

/** An agent: its tabs, its instructions on a phone, a new version to accept, and each setting. */
export const agentMatcher = partsMatcher('agentId', {
  access: null,
  instructions: null,
  settings: 'setting',
  version: null,
});

/** Every member reads an agent; one's own settings of it are for whoever works (ADR-0077). */
export const agentPartGuard: CanActivateFn = (route, state) =>
  route.paramMap.get('part') !== 'settings' || companyWorkerGuard(route, state);

/** A skill: its tabs, each of its versions, and a new one. */
export const skillMatcher = partsMatcher('skillId', {
  'new-version': null,
  sharing: null,
  versions: 'version',
});

/** The pages under `/c/:companyId` (plan §3); the menu's places are in `core/places.ts`. */
export const companyRoutes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'inbox' },

  // --- Work: every member -----------------------------------------------------------------
  {
    path: 'inbox',
    title: 'Inbox',
    data: { screen: 'list' },
    loadComponent: () => import('./pages/company/inbox/inbox').then((m) => m.Inbox),
  },
  // Where agents may reach the person outside Tinfirm (ADR-0133): from the inbox and the user menu.
  {
    path: 'notifications',
    title: 'Notifications',
    data: { screen: 'list' },
    loadComponent: () =>
      import('./pages/company/notifications/notifications-page').then((m) => m.NotificationsPage),
  },
  // What the Setup assistant and the person's AI clients propose: reached from the inbox.
  {
    matcher: draftsMatcher,
    title: 'Drafts',
    data: { screen: 'page' },
    loadComponent: () => import('./pages/company/drafts/drafts-page').then((m) => m.DraftsPage),
  },
  {
    path: 'assistant',
    title: 'Setup assistant',
    canActivate: [companyWorkerGuard],
    loadComponent: () =>
      import('./pages/company/assistant/assistant-entry').then((m) => m.AssistantEntry),
  },
  // The list stays while a conversation of it is open, beside it or under it (ADR-0145).
  {
    path: 'conversations',
    title: 'Conversations',
    data: { screen: 'list' },
    loadComponent: () =>
      import('./pages/company/conversations/conversations').then((m) => m.Conversations),
    children: [
      {
        path: 'new',
        title: 'New conversation',
        canActivate: [companyWorkerGuard],
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/conversations/new-conversation').then((m) => m.NewConversation),
      },
      {
        path: ':conversationId',
        title: 'Conversation',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/conversations/conversation-page').then((m) => m.ConversationPage),
      },
      {
        path: ':conversationId/runs/:runId',
        title: 'Run',
        data: { screen: 'page' },
        loadComponent: () => import('./pages/company/runs/run').then((m) => m.RunPage),
      },
    ],
  },
  // The address of a run in mails and chats: it leads to the run under its conversation.
  {
    path: 'runs/:runId',
    title: 'Run',
    data: { screen: 'page' },
    loadComponent: () => import('./pages/company/runs/run').then((m) => m.RunPage),
  },
  {
    path: 'agents/new',
    title: 'New agent',
    canActivate: [companyWorkerGuard],
    data: { screen: 'page' },
    loadComponent: () => import('./pages/company/agents/agent-editor').then((m) => m.AgentEditor),
  },
  // The agents that ship with Tinfirm to start one's own from (ADR-0139).
  {
    path: 'agents/templates',
    title: 'Agent templates',
    canActivate: [companyWorkerGuard],
    data: { screen: 'list' },
    loadComponent: () =>
      import('./pages/company/agents/agent-templates').then((m) => m.AgentTemplates),
  },
  {
    path: 'agents/:agentId/edit',
    title: 'Edit agent',
    data: { screen: 'page' },
    loadComponent: () => import('./pages/company/agents/agent-editor').then((m) => m.AgentEditor),
  },
  // The agent's test cases (ADR-0138), for whoever edits it.
  {
    path: 'agents/:agentId/tests',
    title: 'Test cases',
    data: { screen: 'page' },
    loadComponent: () => import('./pages/company/agents/agent-tests').then((m) => m.AgentTests),
  },
  // The list stays while an agent of it is open, beside it or under it (ADR-0146).
  {
    path: 'agents',
    title: 'Agents',
    data: { screen: 'list' },
    loadComponent: () => import('./pages/company/agents/agents').then((m) => m.Agents),
    children: [
      {
        matcher: agentMatcher,
        title: 'Agent',
        canActivate: [agentPartGuard],
        data: { screen: 'page' },
        loadComponent: () => import('./pages/company/agents/agent-page').then((m) => m.AgentPage),
      },
    ],
  },
  // The library of skills (ADR-0064): every member reads it and creates skills.
  {
    path: 'skills',
    title: 'Skills',
    data: { screen: 'list' },
    loadComponent: () => import('./pages/company/skills/skills').then((m) => m.Skills),
    children: [
      {
        path: 'new',
        title: 'New skill',
        canActivate: [companyWorkerGuard],
        data: { screen: 'page' },
        loadComponent: () => import('./pages/company/skills/new-skill').then((m) => m.NewSkill),
      },
      {
        matcher: skillMatcher,
        title: 'Skill',
        data: { screen: 'page' },
        loadComponent: () => import('./pages/company/skills/skill-page').then((m) => m.SkillPage),
      },
    ],
  },
  {
    path: 'triggers/new',
    title: 'New trigger',
    canActivate: [companyWorkerGuard],
    data: { screen: 'page' },
    loadComponent: () =>
      import('./pages/company/triggers/trigger-editor').then((m) => m.TriggerEditor),
  },
  {
    path: 'triggers/:triggerId/edit',
    title: 'Edit trigger',
    data: { screen: 'page' },
    loadComponent: () =>
      import('./pages/company/triggers/trigger-editor').then((m) => m.TriggerEditor),
  },
  // The reader's own spend, from their accounts' budget and their profile.
  {
    path: 'accounts/spend',
    title: 'My spend',
    data: { screen: 'page' },
    loadComponent: () => import('./pages/company/spend/my-spend').then((m) => m.MySpend),
  },
  {
    path: 'triggers',
    title: 'Triggers',
    data: { screen: 'list' },
    loadComponent: () => import('./pages/company/triggers/triggers').then((m) => m.Triggers),
    children: [
      {
        path: ':triggerId',
        title: 'Trigger',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/triggers/trigger-page').then((m) => m.TriggerPage),
      },
    ],
  },
  {
    path: 'accounts',
    title: 'Accounts',
    data: { screen: 'list' },
    canActivate: [companyWorkerGuard],
    loadComponent: () => import('./pages/company/accounts/accounts').then((m) => m.Accounts),
  },

  // --- Company: OWNER and ADMIN ------------------------------------------------------------
  {
    path: 'systems/new',
    title: 'Add a system',
    canActivate: [companyAdminGuard],
    data: { screen: 'page' },
    loadComponent: () => import('./pages/company/systems/new-system').then((m) => m.NewSystem),
  },
  // A member reaches their own MCP server's page from Accounts; the server answers 404 otherwise.
  {
    path: 'systems',
    title: 'Systems',
    canActivate: [companySystemsGuard],
    runGuardsAndResolvers: 'always',
    data: { screen: 'list' },
    loadComponent: () => import('./pages/company/systems/systems').then((m) => m.Systems),
    children: [
      {
        path: ':systemId',
        title: 'System',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/systems/system-page').then((m) => m.SystemPage),
      },
    ],
  },
  {
    path: 'service-identities',
    title: 'Service accounts',
    canActivate: [companyAdminGuard],
    data: { screen: 'list' },
    loadComponent: () =>
      import('./pages/company/service-identities/service-identities').then(
        (m) => m.ServiceIdentities,
      ),
    children: [
      {
        path: ':principalId',
        title: 'Service account',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/service-identities/service-identity-page').then(
            (m) => m.ServiceIdentityPage,
          ),
      },
    ],
  },
  // The company's spend; everyone else has `accounts/spend` (ADR-0146).
  {
    path: 'spend',
    title: 'Spend',
    canActivate: [companySpendGuard],
    data: { screen: 'list' },
    loadComponent: () => import('./pages/company/spend/spend-page').then((m) => m.SpendPage),
  },
  {
    path: 'budgets',
    title: 'Budgets',
    canActivate: [companyAdminGuard],
    data: { screen: 'list' },
    loadComponent: () => import('./pages/company/model-access/budgets').then((m) => m.Budgets),
  },
  {
    path: 'models',
    title: 'Models',
    canActivate: [companyAdminGuard],
    data: { screen: 'list' },
    loadComponent: () => import('./pages/company/model-access/models').then((m) => m.Models),
    children: [
      {
        path: 'gateway',
        title: 'Model gateway',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/model-access/gateway-page').then((m) => m.GatewayPage),
      },
    ],
  },
  {
    path: 'runner-hosts',
    title: 'Runner hosts',
    canActivate: [companyAdminGuard],
    data: { screen: 'list' },
    loadComponent: () =>
      import('./pages/company/runner-hosts/runner-hosts').then((m) => m.RunnerHosts),
    children: [
      {
        path: ':hostId',
        title: 'Runner host',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/runner-hosts/runner-host-page').then((m) => m.RunnerHostPage),
      },
    ],
  },
  // Before ADR-0146 the groups were a tab of Members, and who left had a page under it.
  {
    path: 'members/departures/:principalId',
    redirectTo: ({ params }) => `/c/${params['companyId']}/left/${params['principalId']}`,
  },
  {
    path: 'members',
    title: 'Members',
    canActivate: [groupsTabGuard, companyAdminGuard],
    data: { screen: 'list' },
    loadComponent: () => import('./pages/company/members/members').then((m) => m.Members),
    children: [
      {
        path: ':userId',
        title: 'Member',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/members/member-page').then((m) => m.MemberPage),
      },
    ],
  },
  {
    path: 'groups',
    title: 'Groups',
    canActivate: [companyAdminGuard],
    data: { screen: 'list' },
    loadComponent: () => import('./pages/company/groups/groups').then((m) => m.Groups),
    children: [
      {
        path: ':groupId',
        title: 'Group',
        data: { screen: 'page' },
        loadComponent: () => import('./pages/company/groups/group-page').then((m) => m.GroupPage),
      },
    ],
  },
  {
    path: 'left',
    title: 'Who left',
    canActivate: [companyAdminGuard],
    data: { screen: 'list' },
    loadComponent: () => import('./pages/company/members/left').then((m) => m.Left),
    children: [
      {
        path: ':principalId',
        title: 'A member who left',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/members/departure-page').then((m) => m.DeparturePage),
      },
    ],
  },
  {
    path: 'audit',
    title: 'Audit log',
    canActivate: [companyAdminGuard],
    data: { screen: 'list' },
    loadComponent: () => import('./pages/company/company-audit').then((m) => m.CompanyAudit),
  },
  // The security review of runs (ADR-0125): whoever reads the audit log reads its findings.
  {
    path: 'findings/checks',
    title: 'What is checked',
    canActivate: [companyAdminGuard],
    data: { screen: 'page' },
    loadComponent: () =>
      import('./pages/company/findings/finding-checks').then((m) => m.FindingChecks),
  },
  // The list stays while a finding is open, beside it or under it.
  {
    path: 'findings',
    title: 'Findings',
    canActivate: [companyAdminGuard],
    data: { screen: 'list' },
    loadComponent: () => import('./pages/company/findings/findings').then((m) => m.Findings),
    children: [
      {
        path: ':findingId',
        title: 'Finding',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/findings/finding-page').then((m) => m.FindingPage),
      },
    ],
  },
  // Every member reads the company's stop and their own suspension here; admins see every switch.
  {
    path: 'kill-switches',
    title: 'Kill switches',
    data: { screen: 'list' },
    loadComponent: () =>
      import('./pages/company/kill-switches/kill-switches').then((m) => m.KillSwitchesPage),
  },
  // One list of sections (ADR-0146), each a page: over the list on a phone, beside it from 72rem.
  {
    path: 'settings',
    title: 'Settings',
    data: { screen: 'list' },
    canActivate: [companyAdminGuard],
    loadComponent: () =>
      import('./pages/company/settings/settings-home').then((m) => m.SettingsHome),
    children: [
      {
        path: 'general',
        title: 'General settings',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/settings/general-settings').then((m) => m.GeneralSettings),
      },
      {
        path: 'licence',
        title: 'Licence',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/settings/licence-settings').then((m) => m.LicenceSettings),
      },
      {
        path: 'sign-in',
        title: 'Sign-in',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/settings/sign-in-settings').then((m) => m.SignInSettings),
      },
      {
        path: 'sign-in/scim',
        title: 'SCIM',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/settings/scim-settings').then((m) => m.ScimSettings),
      },
      {
        path: 'sign-in/providers/:providerId',
        title: 'Identity provider',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/settings/sign-in-provider').then((m) => m.SignInProvider),
      },
      {
        path: 'members',
        title: 'What members may use',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/settings/member-use-settings').then((m) => m.MemberUseSettings),
      },
      {
        path: 'access-reviews',
        title: 'Access reviews',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/settings/access-review-setting').then(
            (m) => m.AccessReviewSetting,
          ),
      },
      {
        path: 'assistant',
        title: 'Setup assistant settings',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/settings/assistant-settings').then(
            (m) => m.AssistantSettingsSection,
          ),
      },
      {
        path: 'memory',
        title: 'Memory settings',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/settings/memory-settings').then((m) => m.MemorySettingsSection),
      },
      {
        path: 'notifications',
        title: 'Notification settings',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/settings/notification-settings').then(
            (m) => m.NotificationSettingsSection,
          ),
      },
      {
        path: 'limits',
        title: 'Chats and webhooks',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/settings/chat-rates-setting').then((m) => m.ChatRatesSetting),
      },
      {
        path: 'ai-apps',
        title: 'AI apps',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/settings/ai-apps-settings').then((m) => m.AiAppsSettingsSection),
      },
      {
        path: 'mail',
        title: 'Mail add-ins',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/settings/mail-settings').then((m) => m.MailSettings),
      },
      {
        path: 'secrets',
        title: 'Secrets',
        data: { screen: 'page' },
        loadComponent: () => import('./pages/company/secrets/secrets').then((m) => m.Secrets),
      },
      {
        path: 'retention',
        title: 'Retention',
        data: { screen: 'page' },
        loadComponent: () =>
          import('./pages/company/retention/retention').then((m) => m.RetentionPage),
      },
      { path: '**', redirectTo: '' },
    ],
  },

  // --- Older paths, redirected to the pages that replace them --------------------------------
  { path: 'work', redirectTo: 'conversations' },
  { path: 'work/:workItemId', redirectTo: 'conversations' },
  { path: 'connections', redirectTo: 'systems' },
  { path: 'connections/:connectionId', redirectTo: 'systems' },
  { path: 'credentials', redirectTo: 'models' },
  {
    path: 'model-access',
    redirectTo: ({ params, queryParams }) => modelAccessPage(params, queryParams),
  },
  { path: 'runners', redirectTo: 'runner-hosts' },
  { path: 'secrets', redirectTo: 'settings/secrets' },
  { path: 'retention', redirectTo: 'settings/retention' },
];

export const routes: Routes = [
  {
    path: 'login',
    title: 'Sign in',
    canActivate: [guestGuard],
    loadComponent: () => import('./pages/login/login').then((m) => m.Login),
  },
  {
    // The consent page of the OAuth authorization server (ADR-0045), outside the app shell.
    path: 'authorize',
    title: 'Authorize an app',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/authorize/authorize').then((m) => m.Authorize),
  },
  // The Outlook add-in (ADR-0074), outside the shell and without a session: its sign-in callback,
  // then its task pane, which call the company's MCP endpoint with a bearer token.
  {
    path: 'outlook/callback',
    title: 'Signing in',
    loadComponent: () => import('./pages/outlook/outlook-callback').then((m) => m.OutlookCallback),
  },
  {
    path: 'outlook/:companyId',
    title: 'Ask an agent',
    loadComponent: () => import('./pages/outlook/task-pane').then((m) => m.TaskPane),
  },
  {
    // The Gmail add-on's sign-in link (ADR-0083), outside the shell: the token is in the fragment.
    path: 'gmail/link/:companyId',
    title: 'Link your Google account',
    canActivate: [gmailLinkGuard],
    loadComponent: () => import('./pages/link/gmail-link').then((m) => m.GmailLinkPage),
  },
  {
    // A chat user's sign-in link (package 5, §5.4), outside the shell: the token is in the fragment.
    path: 'link/:companyId',
    title: 'Link your chat account',
    canActivate: [chatLinkGuard],
    loadComponent: () => import('./pages/link/chat-link').then((m) => m.ChatLinkPage),
  },
  {
    path: '',
    pathMatch: 'full',
    title: 'Home',
    canActivate: [authGuard, homeRedirectGuard],
    loadComponent: () => import('./pages/home/no-company').then((m) => m.NoCompany),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./shell/shell').then((m) => m.Shell),
    children: [
      {
        path: 'c/:companyId',
        loadComponent: () => import('./pages/company/company-layout').then((m) => m.CompanyLayout),
        children: companyRoutes,
      },
      {
        path: 'me',
        title: 'Profile',
        data: { screen: 'list' },
        loadComponent: () => import('./pages/me/profile').then((m) => m.Profile),
      },
      // What a phone opens from the profile; a computer shows both beside it.
      {
        path: 'me/tokens',
        title: 'Access tokens',
        data: { screen: 'page' },
        loadComponent: () => import('./pages/me/tokens-page').then((m) => m.TokensPage),
      },
      {
        path: 'me/apps',
        title: 'Connected apps',
        data: { screen: 'page' },
        loadComponent: () => import('./pages/me/apps-page').then((m) => m.AppsPage),
      },
      {
        path: 'admin',
        canActivate: [adminGuard],
        children: [
          // A phone begins with the list of these pages; a computer shows them as tabs.
          {
            path: '',
            pathMatch: 'full',
            title: 'Instance',
            canMatch: [phoneGuard],
            data: { screen: 'list' },
            loadComponent: () => import('./pages/admin/instance-home').then((m) => m.InstanceHome),
          },
          { path: '', pathMatch: 'full', redirectTo: 'users' },
          {
            path: 'users',
            title: 'Users',
            data: { screen: 'page' },
            loadComponent: () => import('./pages/admin/users/users').then((m) => m.Users),
          },
          {
            path: 'companies',
            title: 'Companies',
            data: { screen: 'page' },
            loadComponent: () =>
              import('./pages/admin/companies/companies').then((m) => m.Companies),
          },
          {
            path: 'audit',
            title: 'Instance audit log',
            data: { screen: 'page' },
            loadComponent: () =>
              import('./pages/admin/instance-audit').then((m) => m.InstanceAudit),
          },
          {
            path: 'licence',
            title: 'Licence',
            data: { screen: 'page' },
            loadComponent: () => import('./pages/admin/licence/licence').then((m) => m.LicencePage),
          },
          {
            path: 'errors',
            title: 'Errors',
            data: { screen: 'page' },
            loadComponent: () =>
              import('./pages/admin/error-reports/error-reports').then((m) => m.ErrorReports),
          },
        ],
      },
    ],
  },
  {
    path: '**',
    title: 'Not found',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/not-found').then((m) => m.NotFoundPage),
  },
];
