import type {
  AccessReview,
  AccessReviewItem,
  AccessReviewRemovalRequest,
  Agent,
  AgentRepository,
  AgentSystem,
  AgentTool,
} from '../../../api/generated/models';
import { ACCESS_LABELS, SYSTEM_KIND_LABELS, TOOL_EFFECT_LABELS } from '../../../shared/labels';
import { plural } from '../../../shared/words';
import { toolModeWords } from './agent-labels';

/** What is known of a thing's use in the last 90 days (ADR-0128). */
export interface AccessUsage {
  /** "412 times", "never used", "its reads are not recorded". */
  readonly text: string;
  /** A tool that was never used, or not lately. */
  readonly unused: boolean;
  readonly lastUsedAt: string | null;
}

/** A tool, a repository or a host of the agent. */
export interface AccessRow {
  readonly key: string;
  readonly name: string;
  readonly mono: boolean;
  /** "Writes", "Repository, read-only", why it needs a host. */
  readonly kind: string;
  /** How a call of a tool goes: "Allowed", "Asks you". */
  readonly mode: string | null;
  /** Known to whoever may edit the agent. */
  readonly usage: AccessUsage | null;
  readonly removal: AccessReviewRemovalRequest | null;
}

/** A system with its tools and repositories, or the network hosts. */
export interface AccessGroup {
  readonly key: string;
  readonly name: string;
  /** "4 tools, 1 asks you first". */
  readonly value: string;
  /** "one never used". */
  readonly warning: string;
  readonly rows: readonly AccessRow[];
  /** The whole system. */
  readonly removal: AccessReviewRemovalRequest | null;
}

type UsageOf = (
  kind: AccessReviewItem['kind'],
  id: string | undefined,
  tool?: string,
) => AccessReviewItem | undefined;

function usageOf(item: AccessReviewItem | undefined): AccessUsage | null {
  if (!item) return null;
  const uses = item.recentUses ?? 0;
  const lastUsedAt = item.lastUsedAt ?? null;
  // Pushes to a repository are recorded and its reads are not: without a push it may still be read
  // every night, so it is never called unused. Nor does Tinfirm see what a sandbox fetches.
  if (item.kind === 'REPOSITORY') {
    const pushes =
      item.usage === 'USED'
        ? plural(uses, 'push', 'pushes')
        : item.recentUses == null
          ? ''
          : lastUsedAt
            ? 'no push in 90 days'
            : 'never pushed to';
    return {
      text: [pushes, 'its reads are not recorded'].filter(Boolean).join(', '),
      unused: false,
      lastUsedAt: null,
    };
  }
  if (item.usage === 'NEVER_USED') return { text: 'never used', unused: true, lastUsedAt };
  if (item.usage === 'NOT_IN_90_DAYS') {
    return { text: 'not used in 90 days', unused: true, lastUsedAt };
  }
  return item.usage === 'USED'
    ? { text: plural(uses, 'time'), unused: false, lastUsedAt }
    : { text: 'its use is not recorded', unused: false, lastUsedAt: null };
}

function toolRow(system: AgentSystem, tool: AgentTool, usage: UsageOf): AccessRow {
  const item = usage('TOOL', system.systemId, tool.name);
  return {
    key: `TOOL:${system.systemId}:${tool.name}`,
    name: tool.title || tool.name,
    mono: false,
    kind: tool.effect ? TOOL_EFFECT_LABELS[tool.effect] : 'Its system no longer serves it',
    mode: toolModeWords(tool),
    usage: usageOf(item),
    removal: item ? { kind: 'TOOL', systemId: system.systemId, tool: tool.name } : null,
  };
}

function repositoryRow(repository: AgentRepository, usage: UsageOf): AccessRow {
  const item = usage('REPOSITORY', repository.repositoryId);
  return {
    key: `REPOSITORY:${repository.repositoryId}`,
    name: repository.name,
    mono: true,
    kind: `Repository, ${ACCESS_LABELS[repository.access]}`,
    mode: null,
    usage: usageOf(item),
    removal: item ? { kind: 'REPOSITORY', repositoryId: repository.repositoryId } : null,
  };
}

/** The unused first, so that the reader sees what to remove without a search. */
const unusedFirst = (rows: readonly AccessRow[]): AccessRow[] => [
  ...rows.filter((row) => row.usage?.unused),
  ...rows.filter((row) => !row.usage?.unused),
];

function systemGroup(agent: AccessAgent, system: AgentSystem, usage: UsageOf): AccessGroup {
  const tools = unusedFirst(system.tools.map((tool) => toolRow(system, tool, usage)));
  const repositories = agent.repositories.filter((r) => r.systemId === system.systemId);
  const asks = tools.filter(
    (row) => row.mode === 'Asks you' || row.mode === 'Two approvers',
  ).length;
  const unused = tools.filter((row) => row.usage?.unused);
  const kind = SYSTEM_KIND_LABELS[system.kind];
  const holds = [
    tools.length > 0 ? plural(tools.length, 'tool') : '',
    asks > 0 ? `${asks} ${asks === 1 ? 'asks' : 'ask'} first` : '',
    repositories.length === 1
      ? repositories[0].name
      : repositories.length > 1
        ? plural(repositories.length, 'repository', 'repositories')
        : '',
  ].filter(Boolean);
  const never = unused.every((row) => row.usage?.text === 'never used');
  return {
    key: `SYSTEM:${system.systemId}`,
    name: system.name,
    value: [
      kind === system.name ? '' : kind,
      holds.length > 0 ? holds.join(', ') : 'Nothing the agent may use',
    ]
      .filter(Boolean)
      .join(' · '),
    warning:
      unused.length > 0
        ? `${unused.length === 1 ? 'one' : unused.length} ${never ? 'never used' : 'unused'}`
        : '',
    rows: [...tools, ...repositories.map((r) => repositoryRow(r, usage))],
    removal: usage('SYSTEM', system.systemId)
      ? { kind: 'SYSTEM', systemId: system.systemId }
      : null,
  };
}

export type AccessAgent = Pick<Agent, 'systems' | 'repositories' | 'hosts'>;

/**
 * What the agent may use, each system with its tools and repositories and then the network hosts,
 * with what the review knows of each one's use. Without a review (the reader may not edit the
 * agent) nothing is said of it and nothing can be removed.
 */
export function accessGroups(agent: AccessAgent, review: AccessReview | null): AccessGroup[] {
  const usage: UsageOf = (kind, id, tool) =>
    review?.items.find(
      (item) =>
        item.kind === kind &&
        (kind === 'HOST'
          ? item.host === id
          : kind === 'REPOSITORY'
            ? item.repositoryId === id
            : item.systemId === id && (kind === 'SYSTEM' || item.tool === tool)),
    );
  const groups = agent.systems.map((system) => systemGroup(agent, system, usage));
  // A repository of a system the agent does not list, which its turns still get.
  const listed = new Set(agent.systems.map((s) => s.systemId));
  const others = agent.repositories.filter((r) => !listed.has(r.systemId));
  if (others.length > 0) {
    groups.push({
      key: 'REPOSITORIES',
      name: 'Repositories',
      value: others.map((r) => r.name).join(', '),
      warning: '',
      rows: others.map((r) => repositoryRow(r, usage)),
      removal: null,
    });
  }
  if (agent.hosts.length > 0) {
    groups.push({
      key: 'HOSTS',
      name: 'Network hosts',
      value: agent.hosts.map((h) => h.host).join(', '),
      warning: '',
      rows: agent.hosts.map((h) => {
        const item = usage('HOST', h.host);
        return {
          key: `HOST:${h.host}`,
          name: h.host,
          mono: true,
          kind: h.reason ?? 'Network host',
          mode: null,
          usage: usageOf(item),
          removal: item ? { kind: 'HOST', host: h.host } : null,
        };
      }),
      removal: null,
    });
  }
  return groups;
}

/**
 * The review in a line: "2 of 6 tools never used". Only a tool is ever counted, because every call
 * of one is recorded.
 */
export function reviewHeadline(groups: readonly AccessGroup[]): string {
  const tools = groups.flatMap((g) => g.rows).filter((row) => row.key.startsWith('TOOL:'));
  const unused = tools.filter((row) => row.usage?.unused);
  if (groups.length === 0) return 'It reaches nothing';
  if (tools.length === 0) return 'It has no tool';
  if (unused.length === 0) return 'Every tool was used in the last 90 days';
  const never = unused.every((row) => row.usage?.text === 'never used');
  return `${unused.length} of ${plural(tools.length, 'tool')} ${never ? 'never used' : 'not used in 90 days'}`;
}
