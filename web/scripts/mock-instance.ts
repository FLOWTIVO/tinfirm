import type {
  AdminLicence,
  AuditEvent,
  Company,
  ErrorReport,
  ErrorReportDetail,
  ErrorReporting,
  User,
} from '../src/app/api/generated/models';
import { aLicenceKey } from '../src/app/testing/fixtures';
import type { Answer } from './mock-setup';

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const day = (days: number) => ago(days).slice(0, 10);

function aUser(displayName: string, overrides: Partial<User> = {}): User {
  return {
    id: `u-${displayName.split(' ')[0].toLowerCase()}`,
    displayName,
    email: `${displayName.split(' ')[0].toLowerCase()}@acme.test`,
    active: true,
    authSource: 'OIDC',
    instanceAdmin: false,
    createdAt: ago(300),
    lastLoginAt: ago(0.05),
    ...overrides,
  };
}

const USERS = [
  aUser('Alice Novak', { authSource: 'LOCAL', instanceAdmin: true }),
  aUser('Ana Costa'),
  aUser('Bob Svoboda', { lastLoginAt: ago(18) }),
  aUser('Ivan Ilic', { authSource: 'LOCAL', instanceAdmin: true, lastLoginAt: ago(22) }),
  aUser('Mia Chen', { authSource: 'SCIM', lastLoginAt: null }),
  aUser('Omar Reyes', { authSource: 'SAML', lastLoginAt: ago(31) }),
  aUser('Tom Berg', { active: false, lastLoginAt: ago(23) }),
];

const COMPANIES: Company[] = [
  { id: 'c-acme', name: 'Acme', key: 'acme', myRole: 'OWNER', createdAt: ago(304) },
  { id: 'c-beta', name: 'Beta Labs', key: null, createdAt: ago(53) },
];

const HASH = '9f2c4e81'.repeat(8);

function anEvent(
  seq: number,
  action: string,
  days: number,
  user: User | null,
  more: Partial<AuditEvent> = {},
): AuditEvent {
  return {
    id: `event-${seq}`,
    seq,
    action,
    occurredAt: ago(days),
    actor: user
      ? { type: 'USER', id: user.id, display: user.displayName }
      : { type: 'SYSTEM', display: 'system' },
    hash: HASH,
    prevHash: HASH,
    details: {},
    ...more,
  };
}

const about = (user: User) => ({
  targetType: 'user',
  targetId: user.id,
  targetName: user.displayName,
});

const [alice, , , ivan, mia, , tom] = USERS;

const EVENTS = [
  anEvent(12408, 'auth.login.succeeded', 0.01, alice, {
    ...about(alice),
    details: { method: 'local' },
  }),
  anEvent(12407, 'user.created', 0.02, null, {
    ...about(mia),
    details: { authSource: 'SCIM', instanceAdmin: false },
  }),
  anEvent(12406, 'auth.login.failed', 0.03, null, {
    ...about(ivan),
    actor: { type: 'USER', display: 'anonymous' },
    details: { reason: 'bad_credentials' },
  }),
  anEvent(12405, 'vault.rewrapped', 1, null, { targetType: 'vault', targetId: 'master-key' }),
  anEvent(12404, 'user.updated', 23, alice, {
    ...about(tom),
    details: { fields: ['active'], active: false },
  }),
  anEvent(12403, 'licence.key.applied', 29, ivan, {
    targetType: 'licence',
    targetId: 'LIC-2026-0042',
    details: { rev: 1, seats: 20 },
  }),
];

const ERRORS: ErrorReport[] = [
  {
    id: 'error-gateway',
    source: 'SERVER',
    title: 'com.flowtivo.tinfirm.UpstreamUnavailable',
    message: 'The model gateway answered 503',
    logger: 'com.flowtivo.tinfirm.run.RunService',
    route: 'POST /api/runs/{runId}/turns',
    occurrences: 14,
    unreported: 2,
    firstSeenAt: ago(21),
    lastSeenAt: ago(0.02),
    firstVersion: '1.0.0',
    lastVersion: '1.1.0',
  },
  {
    id: 'error-files',
    source: 'WEB',
    title: 'TypeError',
    message: 'Cannot read the files of a run',
    route: '/c/:companyId/conversations/:conversationId',
    occurrences: 2,
    unreported: 0,
    firstSeenAt: ago(8),
    lastSeenAt: ago(4),
    firstVersion: '1.1.0',
    lastVersion: '1.1.0',
  },
];

const TRACE: ErrorReportDetail = {
  ...ERRORS[0],
  logMessage: 'Turn {} failed',
  runtime: 'Java 25.0.4',
  exceptions: [
    {
      type: 'UpstreamUnavailable',
      message: 'The model gateway answered 503',
      frames: [
        { module: 'RunService', function: 'turn', file: 'RunService.java', line: 412, inApp: true },
        { module: 'Relay', function: 'forward', file: 'Relay.java', line: 188, inApp: true },
        {
          module: 'java.lang.VirtualThread',
          function: 'run',
          file: 'VirtualThread.java',
          line: 309,
          inApp: false,
        },
      ],
    },
  ],
};

/** What an instance admin reads under `/admin`. */
export function instanceAnswers(): Answer[] {
  return [
    [/^\/api\/admin\/users$/, () => ({ items: USERS })],
    [/^\/api\/companies$/, () => ({ items: COMPANIES })],
    [/^\/api\/admin\/audit-events$/, () => ({ items: EVENTS })],
    [/^\/api\/admin\/audit-events\/verification$/, () => ({ valid: true, checkedEvents: 12408 })],
    [
      /^\/api\/admin\/error-reporting$/,
      (): ErrorReporting => ({
        mode: 'AUTOMATIC',
        setBy: 'ADMIN',
        destination: 'errors.flowtivo.com',
        label: 'acme-prod',
        instanceId: '0194a1c2-3c55-7d10-9f2e-5a1b6c7d8e9f',
        pending: 2,
        lastDeliveryAt: ago(0.02),
      }),
    ],
    [/^\/api\/admin\/error-reports$/, () => ({ items: ERRORS })],
    [/^\/api\/admin\/error-reports\/[^/]+$/, () => TRACE],
    [
      /^\/api\/admin\/licence$/,
      (): AdminLicence => ({
        current: aLicenceKey({
          startsAt: day(304),
          endsAt: day(-61),
          appliedAt: ago(29),
          appliedByName: 'Ivan Ilic',
        }),
        next: aLicenceKey({
          rev: 2,
          seats: 30,
          startsAt: day(-62),
          endsAt: day(-426),
          appliedAt: ago(2),
          appliedByName: 'Ivan Ilic',
        }),
      }),
    ],
  ];
}
