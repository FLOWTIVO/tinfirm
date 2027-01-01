import type { AuditEvent, ErrorReport, ErrorReporting, User } from '../../api/generated/models';
import { AT } from './ids';

/** Tag `Admin`: the instance's users, its audit log and its errors. */

export function aUser(displayName: string, overrides: Partial<User> = {}): User {
  const first = displayName.split(' ')[0].toLowerCase();
  return {
    id: `user-${first}`,
    displayName,
    email: `${first}@acme.test`,
    active: true,
    authSource: 'LOCAL',
    instanceAdmin: false,
    createdAt: AT.earlier,
    lastLoginAt: AT.finished,
    ...overrides,
  };
}

/** Someone signed in: an event of the instance's own chain. */
export function anInstanceEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: 'event-1',
    seq: 1,
    action: 'auth.login.succeeded',
    occurredAt: AT.finished,
    actor: { type: 'USER', id: 'user-alice', display: 'Alice Analyst' },
    targetType: 'user',
    targetId: 'user-alice',
    hash: 'a'.repeat(64),
    prevHash: 'b'.repeat(64),
    ...overrides,
  };
}

/** What broke (ADR-0070), scrubbed as the server keeps it. */
export function anErrorReport(overrides: Partial<ErrorReport> = {}): ErrorReport {
  return {
    id: 'r1',
    source: 'SERVER',
    title: 'java.lang.IllegalStateException',
    message: 'Issue <str> at <url>',
    logger: 'com.flowtivo.tinfirm.system.Sync',
    route: 'POST /api/companies/{companyId}/systems/{systemId}/test',
    occurrences: 3,
    unreported: 3,
    firstSeenAt: '2026-10-16T08:00:00Z',
    lastSeenAt: '2026-10-16T09:00:00Z',
    firstVersion: '0.6.0',
    lastVersion: '0.6.1',
    ...overrides,
  };
}

/** An admin keeps the errors here; there is somewhere to send them. */
export function anErrorReporting(overrides: Partial<ErrorReporting> = {}): ErrorReporting {
  return {
    mode: 'LOCAL',
    setBy: 'ADMIN',
    destination: 'errors.example.com',
    instanceId: '0192f1e2-3b4c-7d5e-8f90-a1b2c3d4e5f6',
    pending: 2,
    ...overrides,
  };
}
