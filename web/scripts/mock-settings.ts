import type {
  AiAppPolicy,
  CompanySignIn,
  GmailLink,
  NotificationSettings,
  OAuthGrant,
  PersonalAccessToken,
  ScimStatus,
  ScimToken,
  SecretMeta,
} from '../src/app/api/generated/models';
import { aLicence, aRetention, IDS, noSweep } from '../src/app/testing/fixtures';
import type { Answer } from './mock-setup';

const DAY = 86_400_000;

function days(ago: number): string {
  return new Date(Date.now() - ago * DAY).toISOString();
}

function aSecret(name: string, overrides: Partial<SecretMeta> = {}): SecretMeta {
  return {
    id: `secret-${name}`,
    name,
    version: 1,
    createdAt: days(287),
    updatedAt: days(13),
    createdBy: 'Alice Novak',
    lastAccessedAt: days(4),
    managed: false,
    ...overrides,
  };
}

/** What acts as the reader: their tokens, the apps they connected and their Google accounts. */
export function actsAsYouAnswers(): Answer[] {
  return [
    [
      /^\/api\/me\/tokens$/,
      (): PersonalAccessToken[] => [
        {
          id: 'token-laptop',
          name: 'Laptop scripts',
          scope: 'WRITE',
          createdAt: days(85),
          expiresAt: days(-5),
          lastUsedAt: days(0.1),
        },
        {
          id: 'token-ci',
          name: 'CI of acme/shop',
          scope: 'READ',
          createdAt: days(12),
          expiresAt: days(-78),
          lastUsedAt: days(4),
        },
      ],
    ],
    [
      /^\/api\/me\/oauth\/grants$/,
      (): OAuthGrant[] => [
        {
          id: 'grant-claude',
          client: { clientId: 'claude', name: 'Claude', domain: 'claude.ai' },
          companyId: IDS.company,
          companyName: 'Acme',
          grantedAt: days(40),
          lastUsedAt: days(0.1),
          scopes: ['tinfirm:read', 'tinfirm:write'],
        },
        {
          id: 'grant-chatgpt',
          client: { clientId: 'chatgpt', name: 'ChatGPT', domain: 'chatgpt.com' },
          companyId: IDS.company,
          companyName: 'Acme',
          grantedAt: days(30),
          lastUsedAt: days(13),
          scopes: ['tinfirm:read'],
        },
      ],
    ],
    [
      /^\/api\/me\/gmail\/links$/,
      (): { items: GmailLink[] } => ({
        items: [
          {
            id: 'link-1',
            companyId: IDS.company,
            companyName: 'Acme',
            googleEmail: 'bob@gmail.com',
            linkedAt: days(36),
            lastUsedAt: days(2),
          },
        ],
      }),
    ],
  ];
}

/** What the mocked API answers on the company's settings. */
export function settingsAnswers(company: string): Answer[] {
  const at = (path: string) => new RegExp(`^${company}/${path}$`);
  return [
    [
      /^\/api\/licence$/,
      () =>
        aLicence({
          edition: 'ENTERPRISE',
          customer: 'Acme s.r.o.',
          endsAt: '2027-03-31',
          seats: { licensed: 20, used: 5 },
          features: [
            'AUDIT_ANCHOR',
            'AUDIT_FULL_HISTORY',
            'AUDIT_TOOLS',
            'ELASTIC_RUNNERS',
            'GMAIL_ADDON',
            'LEGAL_HOLDS',
            'OUTLOOK_ADDIN',
            'RETENTION_SETTINGS',
            'RUN_REVIEW',
            'SAML',
            'SCIM',
          ],
        }),
    ],
    [
      at('sign-in'),
      (): CompanySignIn => ({
        samlServed: true,
        providers: [
          {
            id: 'entra',
            name: 'Entra ID',
            kind: 'SAML',
            role: 'MEMBER',
            roleSource: 'IDP',
            roleClaim: 'groups',
            roleMap: { admin: ['tinfirm-admins'], member: ['tinfirm-users'], viewer: [] },
            through: 'COMPANY',
            emailDomains: ['acme.com'],
            directLink: 'https://tinfirm.example.com/login?provider=entra',
            saml: {
              spEntityId: 'https://tinfirm.example.com/saml2/entra',
              acsUrl: 'https://tinfirm.example.com/login/saml2/sso/entra',
              startUrl: 'https://tinfirm.example.com/saml2/authenticate/entra',
              spMetadataUrl: 'https://tinfirm.example.com/saml2/metadata/entra',
              metadataSource: 'https://login.microsoftonline.com/acme/metadata.xml',
              idpEntityId: 'https://sts.windows.net/acme/',
              metadataReadAt: days(0.1),
              validUntil: '2027-02-01T00:00:00Z',
              idpCertificates: [
                {
                  subject: 'CN=Microsoft Azure',
                  notAfter: '2027-09-01T00:00:00Z',
                  sha256: 'ab12cd34ef56ab12cd34ef56',
                },
              ],
              spCertificates: [
                {
                  subject: 'CN=Tinfirm',
                  notAfter: '2029-01-01T00:00:00Z',
                  sha256: 'ff12cd34ef56ab12cd34ef56',
                },
              ],
            },
          },
        ],
      }),
    ],
    [
      at('scim'),
      (): ScimStatus => ({
        baseUrl: 'https://tinfirm.example.com/scim/v2/acme',
        defaultRole: 'MEMBER',
        enabled: true,
        licensed: true,
        roleSource: 'IDP',
      }),
    ],
    [
      at('scim/tokens'),
      (): { items: ScimToken[] } => ({
        items: [
          {
            id: 'scim-1',
            name: 'Entra ID',
            createdAt: days(104),
            createdByName: 'Alice Novak',
            lastUsedAt: days(0.01),
          },
        ],
      }),
    ],
    [at('access-review-settings'), () => ({ intervalDays: 90 })],
    [
      at('access-reviews'),
      () => ({
        total: 1,
        items: [
          {
            agentId: 'agent-release',
            agentName: 'Release writer',
            ownerName: 'Dan Novak',
            dueAt: days(5),
            lastReviewedAt: null,
          },
        ],
      }),
    ],
    [
      at('assistant'),
      () => ({
        enabled: true,
        dailyCapUsd: 5,
        spentTodayUsd: 1.2,
        model: 'claude-haiku-4-5',
        agentId: IDS.agent,
        state: 'READY',
      }),
    ],
    [
      at('notifications/settings'),
      (): NotificationSettings => ({
        agents: 2,
        email: { configured: true, enabled: true, members: 5, from: 'tinfirm@acme.com' },
        push: { enabled: true, members: 3 },
        slack: {
          enabled: true,
          members: 4,
          chats: ['Slack'],
          lastFailure: { at: days(0.2), reason: 'channel_not_found' },
        },
        teams: { enabled: false, members: 0, chats: [] },
        telegram: { connected: false, members: 0 },
      }),
    ],
    [
      at('ai-apps/policy'),
      (): AiAppPolicy => ({
        version: 3,
        shown: 'CHOSEN',
        restrictedToo: false,
        updatedAt: days(20),
        updatedByName: 'Alice Novak',
        apps: [
          { clientId: 'claude', name: 'Claude', domain: 'claude.ai', members: 4, chosen: true },
          {
            clientId: 'chatgpt',
            name: 'ChatGPT',
            domain: 'chatgpt.com',
            members: 2,
            chosen: false,
          },
          { clientId: 'cursor', name: 'Cursor', domain: null, members: 1, chosen: false },
        ],
      }),
    ],
    [
      at('gmail/deployment'),
      () => ({ configured: false, fileName: 'gmail-deployment.json', deployment: '{}' }),
    ],
    [
      at('secrets'),
      () => ({
        items: [
          aSecret('NPM_TOKEN', {
            description: 'Publishing @acme packages',
            version: 3,
            createdBy: 'Ana Costa',
            lastAccessedAt: days(0.1),
          }),
          aSecret('SENTRY_AUTH'),
          aSecret('SYSTEM_CREDENTIAL_GITHUB', {
            managed: true,
            managedBy: 'a system’s credential',
            lastAccessedAt: days(0.1),
          }),
        ],
      }),
    ],
    [
      at('retention'),
      () =>
        aRetention({
          openOlder: 2,
          lastSweptAt: days(0.3),
          nextSweep: noSweep({ conversations: 214, messages: 3120, files: 31, runEvents: 64 }),
        }),
    ],
  ];
}
