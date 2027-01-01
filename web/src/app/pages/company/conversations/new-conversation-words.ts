import type {
  AgentReadiness,
  AgentReadinessSystem,
  ExternalSystem,
  ModelAccessView,
  SystemKind,
} from '../../../api/generated/models';
import { problemMessage, problemReason, toProblem } from '../../../api/problem';
import { isRetryable } from '../../../core/submission-key';
import { formatUsd } from '../../../shared/labels';
import type { Tone } from '../../../shared/place/state-text';
import { formatAbsolute } from '../../../shared/time';
import { readinessPayerLine } from '../../../shared/who-acts-who-pays-view';
import { joinWords, withPeriod } from '../../../shared/words';

/** The kinds of systems a conversation can be about: issues and change requests. */
export const SUBJECT_KINDS: ReadonlySet<SystemKind> = new Set<SystemKind>([
  'JIRA_DC',
  'JIRA_CLOUD',
  'GITHUB',
  'GITLAB',
  'LINEAR',
  'BITBUCKET_CLOUD',
  'BITBUCKET_DC',
]);

/** The most repositories a workspace takes (`ConversationStartRequest.repositoryIds`). */
export const MAX_REPOSITORIES = 20;

/** The systems of the agent the reader would connect first, or sign in to again. */
export const TO_CONNECT: ReadonlySet<AgentReadinessSystem['binding']> = new Set<
  AgentReadinessSystem['binding']
>(['CONNECT', 'RECONNECT_YOURS']);

/** Why nobody can pay, or no host may ever run it (`details.reason` of a refused start). */
const START_REASONS: Record<string, string> = {
  GATEWAY_NOT_CONFIGURED:
    'An admin must set up model access first: the company’s model gateway is not configured.',
  PRINCIPAL_INACTIVE: 'Your model access is switched off. Ask an admin.',
  SUBSCRIPTION_GONE:
    'The subscription your settings pay with is no longer on its runner host. Pick another payer in your settings of the agent.',
  PERSONAL_HOST_CREDENTIAL_ONLY:
    'Your personal runner host runs only work paid by your own subscription.',
  MODEL_REQUIRED:
    'Choose a model in your settings of the agent: your budget pays only for a model the company’s gateway serves.',
  MODEL_NOT_ALLOWED:
    'Your model access does not allow the model in your settings of the agent. Pick another there.',
  NO_RUNNER_HOST: 'No runner host of the company runs this agent’s runtime.',
  NO_HOST_FOR_CREDENTIALS: 'No runner host may carry this conversation’s credentials.',
  CANNOT_RUN_ANYWHERE: 'No runner host may run this conversation as it is set up.',
  NO_HOST_OF_LEVEL:
    'This agent’s runs go only to runner hosts of the level of isolation chosen for it, and no runner host that may run this conversation reports that level. Its editor can choose another level, or an admin can add a host that reports it.',
};

/** A refused start in words: the reason of `MODEL_ACCESS_UNAVAILABLE` or `NO_HOST_FOR_CONVERSATION`. */
export function startProblem(error: unknown): string {
  const problem = toProblem(error);
  if (problem.code === 'MODEL_HOSTING_REQUIRED') {
    // ADR-0131: the server's words name the model, its hosting and what the level needs.
    return problemMessage(error);
  }
  if (problem.code === 'MODEL_ACCESS_UNAVAILABLE' || problem.code === 'NO_HOST_FOR_CONVERSATION') {
    const reason = problemReason(error);
    if (reason && START_REASONS[reason]) return START_REASONS[reason];
  }
  const message = problemMessage(error, {
    AGENT_NOT_USABLE: 'This agent is not shared with you any more.',
  });
  return isRetryable(error) ? `${message} Start again: the conversation is started once.` : message;
}

/**
 * The conversation's title as the server makes it from the first message (`ConversationService.title`):
 * its first line that is not blank, without a heading's `#`s; null for a message still empty.
 */
export function conversationTitle(message: string): string | null {
  const line = message
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (line === undefined) return null;
  return line.replace(/^#+\s*/, '').trim() || 'Conversation';
}

/** What the readiness says before the start, besides the panel (plan §4.2, the states). */
export interface ReadinessNote {
  readonly key: string;
  readonly tone: 'refused' | 'waits';
  readonly text: string;
}

export function readinessNotes(r: AgentReadiness): ReadinessNote[] {
  const notes: ReadinessNote[] = [];
  const payer = r.payer;
  if (payer.state === 'REFUSED') {
    notes.push({
      key: 'payer',
      tone: 'refused',
      text:
        (payer.reason && START_REASONS[payer.reason]) ??
        payer.detail ??
        'Nobody can pay for a conversation with this agent as your settings stand.',
    });
  } else if (payer.state === 'WAITING') {
    const until = payer.until ? formatAbsolute(payer.until) : null;
    const why =
      payer.reason === 'BUDGET_SPENT'
        ? until
          ? `until your budget resets on ${until}`
          : 'until your budget resets'
        : payer.reason === 'HOST_OFFLINE'
          ? 'until the runner host of your subscription is online'
          : 'until your model access works again';
    notes.push({
      key: 'payer',
      tone: 'waits',
      text: `You can start; the first turn waits ${why}.`,
    });
  }
  if (!r.hosts.runnable) {
    notes.push({
      key: 'hosts',
      tone: 'waits',
      text: `No runner host can take it now${r.hosts.reason ? `: ${r.hosts.reason.replace(/\.$/, '')}` : ''}. You can start; the first turn waits.`,
    });
  }
  return notes;
}

/** What stands under the agent's name: what it acts with, or what keeps the first turn from running. */
export interface AgentNote {
  /** `ready`, `connect` (an account of the reader's is missing), `waits` or `refused`. */
  readonly key: 'ready' | 'connect' | 'waits' | 'refused';
  readonly text: string;
  readonly tone: Tone;
}

export function agentNote(r: AgentReadiness, paused: boolean): AgentNote {
  if (r.payer.state === 'REFUSED') {
    return { key: 'refused', text: 'Can’t start yet', tone: 'fail' };
  }
  if (paused || readinessNotes(r).length > 0) {
    return { key: 'waits', text: 'Its first turn waits', tone: 'warn' };
  }
  const missing = r.systems.filter((s) => TO_CONNECT.has(s.binding)).map((s) => s.name);
  if (missing.length > 0) {
    const accounts = missing.length === 1 ? 'account' : 'accounts';
    return { key: 'connect', text: `Needs your ${joinWords(missing)} ${accounts}`, tone: 'human' };
  }
  const uses = r.systems.map((s) => s.name);
  const your = r.systems.every((s) => s.binding === 'OWN') ? 'your ' : '';
  return {
    key: 'ready',
    text: uses.length > 0 ? `Uses ${your}${joinWords(uses)}` : 'Uses no system',
    tone: 'muted',
  };
}

/** Who acts and who pays, in one line: "Acts as you, from your budget. $11.80 left." */
export function paysLine(r: AgentReadiness, access: ModelAccessView | null): string {
  const pays = readinessPayerLine(r, access);
  if (r.payer.state !== 'READY') return withPeriod(pays.text);
  if (r.payer.modelAccess === 'SUBSCRIPTION') return `Acts as you. Paid by: ${pays.text}.`;
  const left = access ? Math.max(0, access.budgetUsd - (access.spentUsd ?? 0)) : null;
  return `Acts as you, from your budget.${left === null ? '' : ` ${formatUsd(left)} left.`}`;
}

/** An issue or a change request, as a link to it says. */
export interface LinkedIssue {
  readonly key: string;
  readonly url: string;
  /** The company's system it is of; null when none fits, or more than one. */
  readonly systemId: string | null;
}

/** The links of each kind of system, with the key its issues and change requests go by. */
const ISSUE_LINKS: readonly {
  readonly kinds: readonly SystemKind[];
  readonly path: RegExp;
  readonly key: (parts: RegExpExecArray) => string;
}[] = [
  {
    kinds: ['JIRA_CLOUD', 'JIRA_DC'],
    path: /\/browse\/([A-Za-z][A-Za-z0-9_]*-\d+)$/,
    key: ([, key]) => key.toUpperCase(),
  },
  {
    kinds: ['LINEAR'],
    path: /^\/[^/]+\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)(?:\/.*)?$/,
    key: ([, key]) => key.toUpperCase(),
  },
  {
    kinds: ['GITLAB'],
    path: /^\/(.+?)\/-\/(issues|work_items|merge_requests)\/(\d+)(?:\/.*)?$/,
    key: ([, project, what, n]) => `${project}${what === 'merge_requests' ? '!' : '#'}${n}`,
  },
  {
    kinds: ['BITBUCKET_DC'],
    path: /\/(?:projects|users)\/([^/]+)\/repos\/([^/]+)\/pull-requests\/(\d+)(?:\/.*)?$/,
    key: ([, project, repository, n]) => `${project}/${repository}#${n}`,
  },
  {
    kinds: ['BITBUCKET_CLOUD'],
    path: /^\/([^/]+\/[^/]+)\/pull-requests\/(\d+)(?:\/.*)?$/,
    key: ([, repository, n]) => `${repository}#${n}`,
  },
  {
    kinds: ['GITHUB'],
    path: /^\/([^/]+\/[^/]+)\/(?:issues|pull)\/(\d+)(?:\/.*)?$/,
    key: ([, repository, n]) => `${repository}#${n}`,
  },
];

const hostOf = (url: string | null | undefined): string | null => {
  try {
    return url ? new URL(url).host.toLowerCase() : null;
  } catch {
    return null;
  }
};

/**
 * What a pasted link is about: its key as the systems write it, and the company's system of that
 * host, or the only one of that kind. Null for a text that is no such link: a key, typed.
 */
export function linkedIssue(
  text: string,
  systems: readonly Pick<ExternalSystem, 'id' | 'kind' | 'baseUrl'>[],
): LinkedIssue | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.username) return null;
  const path = url.pathname.replace(/\/+$/, '');
  for (const link of ISSUE_LINKS) {
    const parts = link.path.exec(path);
    if (!parts) continue;
    const ofKind = systems.filter((s) => link.kinds.includes(s.kind));
    const ofHost = ofKind.filter((s) => hostOf(s.baseUrl) === url.host.toLowerCase());
    const fits = ofHost.length > 0 ? ofHost : ofKind;
    return { key: link.key(parts), url: url.href, systemId: fits.length === 1 ? fits[0].id : null };
  }
  return null;
}
