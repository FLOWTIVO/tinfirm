import type {
  AgentIsolationSetting,
  AgentSkillInput,
  AgentToolInput,
  Draft,
  ExternalSystem,
} from '../../../api/generated/models';
import { RUNTIME_LABELS, SYSTEM_KIND_LABELS } from '../../../shared/labels';
import { SYSTEM_ICON, SYSTEM_KIND_ICONS } from '../../../shared/system-icons';
import { type AgentDraft, type DraftTool, toolsForNewSystem } from '../agents/agent-draft';
import { SOURCE_LABELS } from '../triggers/trigger-labels';
import { ISOLATION_WORDS, triggerFieldText } from './draft-change';
import { draftedSkill, draftedTool } from './draft-prefill';
import type { DraftFacts } from './draft-reads';
import { type DraftNames, fieldText, named } from './draft-text';

/**
 * What a draft that makes something says in its review, in the person's words (ADR-0132): what an
 * agent could do and which of its calls ask first, whom it is shared with, when a trigger fires and
 * what it writes back. Read from the body, which a model wrote, and from what the systems serve now:
 * so a write that would run without asking stands out, and a system the person cannot see says so.
 */

/** `free`: runs without asking; `warn`: the same for a write; `ask`: a person approves each call. */
export type ReachTone = 'free' | 'warn' | 'ask' | 'note';

export interface ReachLine {
  readonly tone: ReachTone;
  readonly label: string;
  /** The tools, or the sentence of a note. */
  readonly items: readonly string[];
}

/** One thing an agent reaches: a system with its tools, a repository or a network host. */
export interface ReachRow {
  readonly key: string;
  readonly kind: 'system' | 'repository' | 'host';
  readonly icon: string;
  readonly name: string;
  readonly detail: string | null;
  readonly lines: readonly ReachLine[];
}

const toolName = (tool: DraftTool) => tool.title || tool.name;

/** An agent's tools of one system, by what a call of them does. */
export function toolLines(tools: readonly DraftTool[]): ReachLine[] {
  const lines: ReachLine[] = [
    {
      tone: 'free',
      label: 'Reads freely',
      items: tools.filter((t) => t.mode === 'ALLOW' && t.effect === 'READ').map(toolName),
    },
    {
      tone: 'warn',
      label: 'Writes without asking',
      items: tools.filter((t) => t.mode === 'ALLOW' && t.effect !== 'READ').map(toolName),
    },
    {
      tone: 'ask',
      label: 'Asks you first',
      items: tools.filter((t) => t.mode === 'ASK' && !t.twoApprovers).map(toolName),
    },
    {
      tone: 'ask',
      label: 'Asks two approvers',
      items: tools.filter((t) => t.mode === 'ASK' && t.twoApprovers).map(toolName),
    },
  ];
  return lines.filter((line) => line.items.length > 0);
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((v): v is Record<string, unknown> => typeof v === 'object' && v !== null)
    : [];
}

const note = (text: string): ReachLine => ({ tone: 'note', label: text, items: [] });

const accessNote = (access: unknown) =>
  note(
    access === 'WRITE' ? 'Reads it, pushes branches and opens change requests' : 'Reads it only',
  );

/** The kind of a system whose name does not say it already. */
function kindDetail(system: ExternalSystem): string | null {
  const kind = SYSTEM_KIND_LABELS[system.kind];
  return kind.toLowerCase() === system.name.trim().toLowerCase() ? null : kind;
}

/** What the agent of an AGENT draft would reach: its systems, repositories and network hosts. */
export function agentReach(body: Draft['body'], facts: DraftFacts): ReachRow[] {
  const systems = records(body['systems']).map((input): ReachRow => {
    const id = String(input['systemId']);
    const system = facts.systems.find((s) => s.id === id);
    const served = facts.tools.get(id);
    const listed = Array.isArray(input['tools']) ? (input['tools'] as AgentToolInput[]) : null;
    const lines = (): ReachLine[] => {
      if (!system)
        return [note('You do not see this system, so the agent cannot be made with it.')];
      if (listed?.length === 0) return [note('No tools: its repositories only.')];
      if (listed) return toolLines(listed.map((t) => draftedTool(t, served ?? null)));
      if (served === undefined) return [note('Reading its tools…')];
      if (served === null) return [note('Every tool it serves: reads run freely, writes ask you.')];
      return toolLines(toolsForNewSystem(served));
    };
    return {
      key: `system:${id}`,
      kind: 'system',
      icon: system ? SYSTEM_KIND_ICONS[system.kind] : SYSTEM_ICON,
      name: system?.name ?? id,
      detail: system ? kindDetail(system) : null,
      lines: lines(),
    };
  });
  const repositories = records(body['repositories']).map((input): ReachRow => {
    const id = String(input['repositoryId']);
    return {
      key: `repository:${id}`,
      kind: 'repository',
      icon: 'lucideGitBranch',
      name: named(id, facts.names),
      detail: null,
      lines: [accessNote(input['access'])],
    };
  });
  const hosts = records(body['hosts']).map((input): ReachRow => {
    const host = String(input['host']);
    return {
      key: `host:${host}`,
      kind: 'host',
      icon: 'lucideGlobe',
      name: host,
      detail: null,
      lines: [note(input['reason'] ? String(input['reason']) : 'No reason given')],
    };
  });
  return [...systems, ...repositories, ...hosts];
}

/** What an agent would reach once a change of it is applied. */
export function reachAfter(agent: Pick<AgentDraft, 'systems' | 'repositories' | 'hosts'>) {
  return [
    ...agent.systems.map((s): ReachRow => {
      const lines = toolLines(s.tools);
      return {
        key: `system:${s.systemId}`,
        kind: 'system',
        icon: SYSTEM_KIND_ICONS[s.kind],
        name: s.name,
        detail: null,
        lines: lines.length > 0 ? lines : [note('No tools: its repositories only.')],
      };
    }),
    ...agent.repositories.map((r): ReachRow => ({
      key: `repository:${r.repositoryId}`,
      kind: 'repository',
      icon: 'lucideGitBranch',
      name: r.name,
      detail: null,
      lines: [accessNote(r.access)],
    })),
    ...agent.hosts.map((h): ReachRow => ({
      key: `host:${h.host}`,
      kind: 'host',
      icon: 'lucideGlobe',
      name: h.host,
      detail: null,
      lines: [note(h.reason || 'No reason given')],
    })),
  ];
}

/** Whether any call of it waits for a person. */
export const asksFirst = (row: ReachRow) => row.lines.some((line) => line.tone === 'ask');

/** A line of a review: a field in words. */
export interface FactRow {
  readonly key: string;
  readonly label: string;
  readonly text: string;
}

const rows = (list: readonly [string, string, string | null | undefined][]): FactRow[] =>
  list.flatMap(([key, label, text]) => (text ? [{ key, label, text }] : []));

const runtimesText = (value: unknown): string | null =>
  Array.isArray(value)
    ? value.map((r) => RUNTIME_LABELS[r as keyof typeof RUNTIME_LABELS] ?? String(r)).join(', ') ||
      null
    : null;

/** "With you only", or whom it would be shared with. */
export function sharedText(body: Draft['body'], names: DraftNames): string {
  const groups = Array.isArray(body['shareGroupIds']) ? body['shareGroupIds'] : [];
  const people = Array.isArray(body['sharePrincipalIds']) ? body['sharePrincipalIds'].length : 0;
  const shared = [
    ...groups.map((id) => named(id, names)),
    ...(people > 0 ? [people === 1 ? '1 person' : `${people} people`] : []),
  ];
  return shared.length > 0 ? `With you and ${shared.join(', ')}` : 'With you only';
}

/** "deep-research, version 3": the skills an AGENT draft gives it, one a line. */
function skillsText(value: unknown, facts: DraftFacts): string | null {
  const lines = records(value).map((input) => {
    const skill = draftedSkill(input as unknown as AgentSkillInput, facts);
    return skill
      ? `${skill.name}, version ${skill.version}`
      : `A skill you do not see (${String(input['skillId'])})`;
  });
  return lines.join('\n') || null;
}

/** What an AGENT draft makes: its name, what it does, whom it is shared with, how it runs. */
export function agentRows(body: Draft['body'], facts: DraftFacts): FactRow[] {
  const { names } = facts;
  const limit = body['turnTimeLimitMinutes'];
  const isolation = body['isolation'] as AgentIsolationSetting | undefined;
  return rows([
    ['name', 'Name', fieldText(body['name'])],
    ['description', 'Does', fieldText(body['description'])],
    ['shares', 'Shared', sharedText(body, names)],
    ['handle', 'Handle', body['handle'] ? `@${String(body['handle'])}` : null],
    ['skills', 'Skills', skillsText(body['skills'], facts)],
    ['runtimes', 'Runtime', runtimesText(body['runtimes'])],
    [
      'isolation',
      'Where its turns run',
      isolation && isolation !== 'AUTOMATIC' ? ISOLATION_WORDS[isolation] : null,
    ],
    [
      'turnTimeLimitMinutes',
      'Time limit of a turn',
      typeof limit === 'number' && limit > 0 ? `${limit} minutes` : null,
    ],
    ['memoryAllowed', 'Memory', body['memoryAllowed'] === false ? 'Not allowed' : null],
    [
      'notificationsAllowed',
      'Notifications',
      body['notificationsAllowed'] === true ? 'It may notify people' : null,
    ],
  ]);
}

/** When the trigger of a TRIGGER draft fires, and what happens then. */
export function triggerRows(
  body: Draft['body'],
  { names }: DraftFacts,
  agentName: string | null = null,
): FactRow[] {
  const source = body['source'] as keyof typeof SOURCE_LABELS;
  const tracker = source === 'TRACKER';
  const settings = (body['settings'] ?? {}) as Record<string, unknown>;
  const text = (key: string) => triggerFieldText(key, body[key], names);
  const subject = body['subject'] && body['subject'] !== 'ANY' ? text('subject') : null;
  return rows([
    ['name', 'Name', fieldText(body['name'])],
    ['agentId', 'Starts', agentName],
    ['source', 'When', SOURCE_LABELS[source] ?? fieldText(source)],
    ['systemId', 'System', text('systemId')],
    ['schedule', 'Schedule', text('schedule')],
    ['channels', 'Channels', text('channels')],
    // A webhook's or a feed's delivery is what "When" says already, unless it names the event.
    [
      'events',
      'Fires on',
      tracker || records(body['events']).some((e) => e['value']) ? text('events') : null,
    ],
    ['subject', 'Watches', subject],
    ['scope', 'Where', tracker ? (text('scope') ?? 'Everything its account sees') : null],
    ['conditions', 'Only when', text('conditions')],
    ['webhookConditions', 'Only when', text('webhookConditions')],
    ['repeat', 'Repeats', body['repeat'] === 'ONCE' ? text('repeat') : null],
    ['hears', 'Also hears', text('hears')],
    [
      'results',
      'Afterwards',
      tracker
        ? (text('results') ?? 'Comments its result on the issue')
        : records([body['results']]).some((r) => r['review'] === true)
          ? 'The team reviews its result'
          : null,
    ],
    ['teamGroupId', 'Team', text('teamGroupId') ?? 'No team: you decide what it asks'],
    ['model', 'Model', fieldText(settings['model'])],
    ['runtime', 'Runtime', settings['runtime'] ? runtimesText([settings['runtime']]) : null],
    ['maxFiringsPerHour', 'Firings an hour, at most', text('maxFiringsPerHour')],
    ['shadow', 'Shadow mode', body['shadow'] === true ? 'On: its runs write nothing' : null],
  ]);
}

/** A PERSONAL_SERVER draft's own MCP server. */
export function serverRows(body: Draft['body']): FactRow[] {
  return rows([
    ['name', 'Name', fieldText(body['name'])],
    ['baseUrl', 'Address', fieldText(body['baseUrl'])],
    [
      'accountsRequired',
      'Account',
      body['accountsRequired'] === false
        ? 'Needs none. Tinfirm checks that it answers without one first'
        : null,
    ],
  ]);
}
