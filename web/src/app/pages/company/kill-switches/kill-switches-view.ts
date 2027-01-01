import type {
  ExternalSystem,
  KillSwitch,
  KillSwitchKind,
  TriggerPausedReason,
} from '../../../api/generated/models';
import { switchLink } from '../../../shared/governance-labels';

/** One thing that is switched off, as a row: what it is, what was done to it, and where it leads. */
export interface SwitchRow {
  readonly kill: KillSwitch;
  readonly name: string;
  readonly icon: string;
  /** "Paused", "Suspended", or why it paused itself: who, when and the reason follow it. */
  readonly verb: string;
  /** What waits with it, or who alone resumes it. */
  readonly note: string;
  readonly link: string[] | null;
}

export interface SwitchGroup {
  readonly heading: string;
  readonly rows: readonly SwitchRow[];
}

const GROUPS: readonly { heading: string; kinds: readonly KillSwitchKind[] }[] = [
  { heading: 'Systems', kinds: ['SYSTEM_PAUSED', 'PERSONAL_MCP_SERVERS_OFF'] },
  {
    heading: 'People and service accounts',
    kinds: ['MEMBER_SUSPENDED', 'SERVICE_IDENTITY_SUSPENDED'],
  },
  { heading: 'Agents and triggers', kinds: ['AGENT_PAUSED', 'TRIGGER_PAUSED'] },
];

const ICONS: Record<KillSwitchKind, string> = {
  RUNS_STOPPED: 'lucideOctagonPause',
  SYSTEM_PAUSED: 'lucidePlug',
  PERSONAL_MCP_SERVERS_OFF: 'lucidePlug',
  MEMBER_SUSPENDED: 'lucideUserX',
  SERVICE_IDENTITY_SUSPENDED: 'lucideBot',
  AGENT_PAUSED: 'lucideBot',
  TRIGGER_PAUSED: 'lucideZap',
};

/** Why a trigger paused itself; one that a person paused says who. */
const TRIGGER_PAUSES: Partial<Record<TriggerPausedReason, string>> = {
  AUTHOR_LEFT: 'Paused itself: its author left the company',
  NOT_ENTITLED: 'Paused itself: its author may no longer use what it uses',
  ACCOUNT_REMOVED: 'Paused itself: an account it acts with was disconnected',
  SYSTEM_REMOVED: 'Paused itself: a system it used was removed',
  ACCOUNT_BROKEN: 'Paused itself: a sign-in it acts with ended',
  SYSTEM_PAUSED: 'Paused with its system',
  TO_ACCEPT: 'Waits for its new author to accept it',
};

function verbOf(kill: KillSwitch): string {
  switch (kill.kind) {
    case 'PERSONAL_MCP_SERVERS_OFF':
      return 'Off for everyone';
    case 'MEMBER_SUSPENDED':
    case 'SERVICE_IDENTITY_SUSPENDED':
      if (kill.cause === 'SCIM') return 'Suspended by the company’s identity provider';
      if (kill.cause === 'USER_DEACTIVATED') return 'Suspended with their Tinfirm account';
      return 'Suspended';
    case 'TRIGGER_PAUSED':
      return TRIGGER_PAUSES[kill.cause as TriggerPausedReason] ?? 'Paused';
    default:
      return 'Paused';
  }
}

function noteOf(kill: KillSwitch): string {
  const triggers = kill.pausedTriggers?.length;
  if (triggers)
    return triggers === 1 ? '1 trigger waits with it' : `${triggers} triggers wait with it`;
  if (kill.cause === 'SCIM') return 'Only it resumes them';
  if (kill.cause === 'USER_DEACTIVATED') return 'An instance admin reactivates it';
  return '';
}

/**
 * What is switched off now in groups (the package 6 contract, §5.4), without the company's stop,
 * which has its own card. Pure, so that every answer of `GET /kill-switches` is tested as a table.
 */
export function switchGroups(switches: readonly KillSwitch[]): SwitchGroup[] {
  return GROUPS.map(({ heading, kinds }) => ({
    heading,
    rows: switches
      .filter(({ kind }) => kinds.includes(kind))
      .map((kill) => ({
        kill,
        name: kill.kind === 'PERSONAL_MCP_SERVERS_OFF' ? 'Members’ own MCP servers' : kill.name,
        icon: ICONS[kill.kind],
        verb: verbOf(kill),
        note: noteOf(kill),
        link: switchLink(kill),
      })),
  })).filter(({ rows }) => rows.length > 0);
}

/**
 * A member's suspension an admin may lift here: an admin's, not one the user's deactivation or the
 * company's identity provider made.
 */
export function memberResumable(kill: KillSwitch): boolean {
  return (
    kill.kind === 'MEMBER_SUSPENDED' &&
    !!kill.userId &&
    kill.cause !== 'USER_DEACTIVATED' &&
    kill.cause !== 'SCIM'
  );
}

/**
 * The systems an admin may pause: the company's own (a personal MCP server is stopped by the
 * company's switch of personal servers, `400 PERSONAL_SYSTEM`), not paused already, by name.
 */
export function pausableSystems(systems: readonly ExternalSystem[]): ExternalSystem[] {
  return systems
    .filter((s) => !s.personal && !s.paused)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** "Resume its 2 triggers too": the resume dialog's choice, or null when the pause paused none. */
export function resumeTriggersLabel(kill: KillSwitch): string | null {
  const n = kill.pausedTriggers?.length ?? 0;
  if (n === 0) return null;
  return n === 1 ? 'Resume its trigger too' : `Resume its ${n} triggers too`;
}
