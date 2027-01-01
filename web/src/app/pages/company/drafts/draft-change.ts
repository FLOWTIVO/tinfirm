import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type {
  Agent,
  AgentHostInput,
  AgentIsolationSetting,
  AgentSkillInput,
  AgentSystemInput,
  AgentToolInput,
  AgentToolMode,
  Draft,
  DraftKind,
  SystemTool,
  Trigger,
} from '../../../api/generated/models';
import { ACCESS_LABELS, RUNTIME_LABELS, TOOL_MODE_LABELS } from '../../../shared/labels';
import { Notice } from '../../../shared/place/notice';
import { plural } from '../../../shared/words';
import {
  type AgentDraft,
  type DraftRepository,
  type DraftSkill,
  type DraftSystem,
  type DraftTool,
  draftOf,
  effectiveMode,
  normalizeHost,
  wideningOf,
} from '../agents/agent-draft';
import { InstructionsDiff } from '../agents/instructions-diff';
import { REPEAT_CHOICES, SUBJECT_LABELS } from '../triggers/trigger-labels';
import { draftedRepository, draftedSkill, draftedSystem, draftedTool } from './draft-prefill';
import type { DraftFacts } from './draft-reads';
import {
  bodyConditionsText,
  channelsText,
  conditionsText,
  type DraftNames,
  eventsText,
  fieldText,
  hearsText,
  NO_NAMES,
  resultsText,
  scheduleText,
} from './draft-text';

/**
 * A drafted change of an agent or a trigger the person already has (ADR-0130, ADR-0132, ADR-0139),
 * as its review shows it: what each field is now and what the draft makes it, the instructions line by
 * line, what it would let the agent do that it cannot now, and why the person cannot apply it when
 * they cannot. Always against the agent or trigger as it is now, read when the review shows, never
 * as the drafter saw it: so the person applies what they read.
 */

/** The kinds of draft that change an agent or a trigger, not make one. */
export const CHANGE_KINDS: ReadonlySet<DraftKind> = new Set<DraftKind>([
  'AGENT_CHANGE',
  'AGENT_SYSTEMS',
  'AGENT_HOSTS',
  'AGENT_DEFINITION',
  'TRIGGER_CHANGE',
]);

export function isChange(draft: Pick<Draft, 'kind'>): boolean {
  return CHANGE_KINDS.has(draft.kind);
}

/** What a change draft changes, as read now, or why it could not be read. */
export type ChangeTarget =
  { readonly agent: Agent } | { readonly trigger: Trigger } | { readonly error: string };

/** The key a change's target is read by: `agent:<id>` or `trigger:<id>`. */
export function targetKey(draft: Pick<Draft, 'kind' | 'targetId'>): string | null {
  if (!isChange(draft) || !draft.targetId) return null;
  return `${draft.kind === 'TRIGGER_CHANGE' ? 'trigger' : 'agent'}:${draft.targetId}`;
}

/**
 * What an Apply is compared against: the agent's version or the trigger's last change. A different
 * one at Apply means it changed while the person read the review.
 */
export function targetStamp(target: ChangeTarget | undefined): string | null {
  if (!target) return null;
  if ('agent' in target) return `v${target.agent.version}`;
  if ('trigger' in target) return target.trigger.updatedAt;
  return null;
}

/** One field the change sets: what it is now and what it would be; null for none. */
export interface ChangeRow {
  readonly key: string;
  readonly label: string;
  /** What of the label's things it is: a tool of "Tools of GitHub". */
  readonly item?: string;
  readonly before: string | null;
  readonly after: string | null;
}

export interface ChangeView {
  /** What it changes: the agent's or the trigger's name. */
  readonly targetName: string;
  readonly rows: readonly ChangeRow[];
  /** The instructions (an agent's) or the instruction (a trigger's), now and after, when it changes them. */
  readonly text: { readonly label: string; readonly before: string; readonly after: string } | null;
  /**
   * What it would let the agent do that it cannot now, in the agent editor's words: people who use
   * it keep the version they accepted until they accept this one.
   */
  readonly widens: readonly string[];
  /** Why the person cannot apply it; null when they can. */
  readonly blocked: string | null;
  /** The agent changed after the draft was made: the review compares with it as it is now. */
  readonly moved: string | null;
}

export const ISOLATION_WORDS: Record<AgentIsolationSetting, string> = {
  AUTOMATIC: 'Automatic: the strongest level the hosts report',
  MACHINE: 'Machine',
  VM_JAIL: 'VM jail',
  CONTAINER: 'Container',
};

/** A tool's mode in the words of the agent's editor, with two approvers where it takes them. */
function modeText(mode: AgentToolMode, twoApprovers: boolean | undefined): string {
  return mode === 'ASK' && twoApprovers ? 'Two approvers' : TOOL_MODE_LABELS[mode];
}

/** What the review shows of a change, against its target as read now; null while it is not read. */
export function changeView(
  draft: Draft,
  target: ChangeTarget | undefined,
  facts: DraftFacts,
): ChangeView | null {
  if (!target) return null;
  if ('error' in target) {
    return {
      targetName: draft.title,
      rows: [],
      text: null,
      widens: [],
      blocked: target.error,
      moved: null,
    };
  }
  if ('trigger' in target) return triggerChange(draft, target.trigger, facts.names);
  return agentChange(draft, target.agent, facts);
}

// --- An agent ----------------------------------------------------------------------------------

function agentChange(draft: Draft, agent: Agent, facts: DraftFacts): ChangeView {
  const { body } = draft;
  const merged = mergedAgent(draft, agent, facts);
  const before = draftOf(agent);
  // Each kind's body holds the parts it changes, and only those: a file's may hold every one.
  const rows: ChangeRow[] = [
    ...aboutRows(body, agent),
    ...(listed(body, 'systems') ? systemRows(agent, before.systems, merged.systems, body) : []),
    ...(listed(body, 'repositories') ? repositoryRows(before, merged) : []),
    ...(listed(body, 'hosts') ? hostRows(agent, merged) : []),
    ...(listed(body, 'skills') ? skillRows(before.skills, merged.skills) : []),
  ];
  const told = body['instructions'];
  const text: ChangeView['text'] =
    typeof told === 'string' && told !== agent.instructions
      ? { label: 'Instructions', before: agent.instructions, after: told }
      : null;
  const widens = wideningOf(agent, merged).map((item) => item.text);
  const blocked = agent.builtIn
    ? 'The Setup assistant itself cannot be changed.'
    : !agent.editableByMe
      ? `You may not edit ${agent.name}. Ask its owner${agent.ownerName ? `, ${agent.ownerName},` : ''} to make this change.`
      : rows.length === 0 && text === null
        ? `It would change nothing: ${agent.name} is already this way. Discard it.`
        : null;
  const moved =
    draft.targetVersion != null && draft.targetVersion !== agent.version
      ? `${agent.name} changed after this was drafted (version ${draft.targetVersion}, now ${agent.version}). This compares the change with it as it is now.`
      : null;
  return { targetName: agent.name, rows, text, widens, blocked, moved };
}

/** The list a body holds under `key`; null when it holds none, which leaves that part as it is. */
function listed<T>(body: Draft['body'], key: string): T[] | null {
  return Array.isArray(body[key]) ? (body[key] as T[]) : null;
}

/**
 * The agent as the change would leave it, in the agent editor's draft: for its widening, and for the
 * editor when the person adjusts the change first. A part its body does not hold stays.
 */
export function mergedAgent(
  draft: Pick<Draft, 'body'>,
  agent: Agent,
  facts: DraftFacts,
): AgentDraft {
  const saved = draftOf(agent);
  const { body } = draft;
  const text = (key: string, was: string) => (typeof body[key] === 'string' ? body[key] : was);
  const flag = (key: string, was: boolean) => (typeof body[key] === 'boolean' ? body[key] : was);
  const limit = body['turnTimeLimitMinutes'];
  const systems =
    listed<AgentSystemInput>(body, 'systems')?.map((input) =>
      mergedSystem(input, saved.systems, facts),
    ) ?? saved.systems;
  const repositories =
    listed<{ repositoryId: string; access: string }>(body, 'repositories')?.map((input) =>
      mergedRepository(input, saved.repositories, facts),
    ) ??
    // A code host taken off the agent takes its repositories along.
    saved.repositories.filter((r) => systems.some((s) => s.systemId === r.systemId));
  return {
    ...saved,
    name: text('name', saved.name),
    handle: text('handle', saved.handle),
    description: text('description', saved.description),
    instructions: text('instructions', saved.instructions),
    runtimes: listed<AgentDraft['runtimes'][number]>(body, 'runtimes') ?? saved.runtimes,
    turnTimeLimitMinutes:
      typeof limit === 'number' ? (limit === 0 ? '' : String(limit)) : saved.turnTimeLimitMinutes,
    memoryAllowed: flag('memoryAllowed', saved.memoryAllowed),
    notificationsAllowed: flag('notificationsAllowed', saved.notificationsAllowed),
    isolation: text('isolation', saved.isolation) as AgentIsolationSetting,
    systems,
    repositories,
    hosts:
      listed<AgentHostInput>(body, 'hosts')?.map((h) => ({
        host: String(h.host),
        reason: h.reason ?? null,
      })) ?? saved.hosts,
    skills:
      listed<AgentSkillInput>(body, 'skills')?.map((input) =>
        mergedSkill(input, saved.skills, facts),
      ) ?? saved.skills,
  };
}

/** A repository as the change leaves it; one the person does not see shows by its id. */
function mergedRepository(
  input: { repositoryId: string; access: string },
  saved: readonly DraftRepository[],
  facts: DraftFacts,
): DraftRepository {
  const access = input.access === 'WRITE' ? 'WRITE' : 'READ';
  const was = saved.find((r) => r.repositoryId === input.repositoryId);
  if (was) return { ...was, access };
  return (
    draftedRepository(input, facts) ?? {
      repositoryId: input.repositoryId,
      systemId: '',
      name: input.repositoryId,
      access,
    }
  );
}

/** A skill as `replaceAgentSkills` would leave it: without a version, at the one it is pinned to. */
function mergedSkill(
  input: AgentSkillInput,
  saved: readonly DraftSkill[],
  facts: DraftFacts,
): DraftSkill {
  const was = saved.find((k) => k.skillId === input.skillId);
  if (was) return { ...was, version: input.version ?? was.version };
  return (
    draftedSkill(input, facts) ?? {
      skillId: input.skillId,
      name: input.skillId,
      description: '',
      version: input.version ?? 1,
      latestVersion: input.version ?? 1,
      deleted: false,
    }
  );
}

/**
 * A system as `replaceAgentSystems` would leave it: without tools, as it is on the agent, and a new
 * one with every tool it serves; with tools, those, each kept as the agent has it where it is
 * listed there.
 */
function mergedSystem(
  input: AgentSystemInput,
  saved: readonly DraftSystem[],
  facts: DraftFacts,
): DraftSystem {
  const was = saved.find((s) => s.systemId === input.systemId);
  if (!was) {
    return (
      draftedSystem(input, facts) ?? {
        systemId: input.systemId,
        name: input.systemId,
        handle: '',
        kind: 'MCP',
        tools: (input.tools ?? []).map((tool) => draftedTool(tool, null)),
      }
    );
  }
  if (!Array.isArray(input.tools)) return was;
  const served = facts.tools.get(input.systemId) ?? null;
  return { ...was, tools: input.tools.map((tool) => mergedTool(tool, was.tools, served)) };
}

function mergedTool(
  input: AgentToolInput,
  saved: readonly DraftTool[],
  served: readonly SystemTool[] | null,
): DraftTool {
  const was = saved.find((t) => t.name === input.name);
  if (!was) return { ...draftedTool(input, served), picked: input.chosenForEffect ?? null };
  const sameMode = was.mode === input.mode;
  // As the server keeps it (AgentToolInput.twoApprovers): absent keeps it on a tool that stays ASK.
  const twoApprovers =
    input.mode === 'ASK' && (input.twoApprovers ?? (sameMode && was.twoApprovers === true));
  return {
    ...was,
    mode: input.mode,
    chosenForEffect: sameMode ? (was.chosenForEffect ?? null) : null,
    picked: input.chosenForEffect ?? null,
    twoApprovers,
  };
}

const ABOUT_FIELDS: readonly { key: string; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'handle', label: 'Handle' },
  { key: 'description', label: 'Description' },
  { key: 'runtimes', label: 'Runtimes' },
  { key: 'isolation', label: 'Where its turns run' },
  { key: 'turnTimeLimitMinutes', label: 'Time limit of a turn' },
  { key: 'memoryAllowed', label: 'Memory' },
  { key: 'notificationsAllowed', label: 'Notifications' },
];

/** The words of an agent's field, now (`agent`) or as the body sets it. */
function aboutText(key: string, value: unknown, agent: Agent): string | null {
  switch (key) {
    case 'runtimes':
      return Array.isArray(value)
        ? value.map((r) => RUNTIME_LABELS[r as keyof typeof RUNTIME_LABELS] ?? String(r)).join(', ')
        : null;
    case 'isolation':
      return ISOLATION_WORDS[value as AgentIsolationSetting] ?? fieldText(value);
    case 'turnTimeLimitMinutes':
      return value === null || value === undefined || value === 0
        ? `The default${agent.defaultTurnTimeLimitMinutes ? ` (${agent.defaultTurnTimeLimitMinutes} minutes)` : ''}`
        : `${String(value)} minutes`;
    case 'memoryAllowed':
      return value === false ? 'Not allowed' : 'Allowed';
    case 'notificationsAllowed':
      return value === true ? 'Allowed' : 'Not allowed';
    case 'handle':
      return value === '' ? 'Made from the name' : fieldText(value);
    default:
      return fieldText(value);
  }
}

function aboutRows(body: Draft['body'], agent: Agent): ChangeRow[] {
  const now: Record<string, unknown> = {
    name: agent.name,
    handle: agent.handle,
    description: agent.description ?? '',
    runtimes: agent.runtimes,
    isolation: agent.isolation?.setting ?? 'AUTOMATIC',
    turnTimeLimitMinutes: agent.turnTimeLimitMinutes ?? null,
    memoryAllowed: agent.memoryAllowed !== false,
    notificationsAllowed: agent.notificationsAllowed === true,
  };
  return ABOUT_FIELDS.filter((f) => body[f.key] !== undefined)
    .map((f) => ({
      key: f.key,
      label: f.label,
      before: aboutText(f.key, now[f.key], agent),
      after: aboutText(f.key, body[f.key], agent),
    }))
    .filter((row) => row.before !== row.after);
}

/** What a system the change adds brings; `whole` when it names no tools, so every tool it serves. */
function addedSystemText(tools: readonly DraftTool[], whole: boolean): string {
  if (tools.length === 0) {
    return whole
      ? 'Every tool it serves: reads allowed, writes ask first'
      : 'With no tools: its repositories only';
  }
  const modes = [...new Set(tools.map((t) => modeText(effectiveMode(t), t.twoApprovers)))].sort();
  return modes
    .map((mode) => {
      const names = tools
        .filter((t) => modeText(effectiveMode(t), t.twoApprovers) === mode)
        .map((t) => t.title || t.name);
      return `${mode}: ${names.join(', ')}`;
    })
    .join('\n');
}

/** Each system added or removed, and each tool of a kept system added, removed or set otherwise. */
function systemRows(
  agent: Agent,
  before: readonly DraftSystem[],
  after: readonly DraftSystem[],
  body: Draft['body'],
): ChangeRow[] {
  const inputs = (Array.isArray(body['systems']) ? body['systems'] : []) as AgentSystemInput[];
  const rows: ChangeRow[] = [];
  for (const system of after) {
    const was = before.find((s) => s.systemId === system.systemId);
    const listed = inputs.find((i) => i.systemId === system.systemId)?.tools;
    if (!was) {
      rows.push({
        key: `system:${system.systemId}`,
        label: system.name,
        before: null,
        after: addedSystemText(system.tools, listed == null),
      });
      continue;
    }
    if (listed == null) continue;
    for (const tool of system.tools) {
      const old = was.tools.find((t) => t.name === tool.name);
      const label = `Tools of ${system.name}`;
      const item = tool.title || tool.name;
      const now = modeText(effectiveMode(tool), tool.twoApprovers);
      const then = old ? modeText(effectiveMode(old), old.twoApprovers) : null;
      if (then !== now)
        rows.push({
          key: `tool:${system.systemId}:${tool.name}`,
          label,
          item,
          before: then,
          after: now,
        });
    }
    for (const old of was.tools) {
      if (system.tools.some((t) => t.name === old.name)) continue;
      rows.push({
        key: `tool:${system.systemId}:${old.name}`,
        label: `Tools of ${system.name}`,
        item: old.title || old.name,
        before: modeText(effectiveMode(old), old.twoApprovers),
        after: null,
      });
    }
  }
  for (const was of before) {
    if (after.some((s) => s.systemId === was.systemId)) continue;
    // A code host takes the agent's repositories on it along.
    const repositories = agent.repositories.filter((r) => r.systemId === was.systemId);
    rows.push({
      key: `system:${was.systemId}`,
      label: was.name,
      before: [
        `With ${plural(was.tools.length, 'tool')}`,
        ...(repositories.length > 0 ? [`and ${repositories.map((r) => r.name).join(', ')}`] : []),
      ].join(' '),
      after: null,
    });
  }
  return rows;
}

/**
 * Each repository added, removed or given another access. One of a system the change takes off is
 * on that system's row already.
 */
function repositoryRows(before: AgentDraft, merged: AgentDraft): ChangeRow[] {
  const rows: ChangeRow[] = [];
  for (const repository of merged.repositories) {
    const was = before.repositories.find((r) => r.repositoryId === repository.repositoryId);
    if (was?.access === repository.access) continue;
    const now = ACCESS_LABELS[repository.access];
    rows.push({
      key: `repository:${repository.repositoryId}`,
      label: was ? repository.name : 'Repository',
      before: was ? ACCESS_LABELS[was.access] : null,
      after: was ? now : `${repository.name}: ${now}`,
    });
  }
  for (const was of before.repositories) {
    if (merged.repositories.some((r) => r.repositoryId === was.repositoryId)) continue;
    if (!merged.systems.some((s) => s.systemId === was.systemId)) continue;
    rows.push({
      key: `repository:${was.repositoryId}`,
      label: 'Repository',
      before: was.name,
      after: null,
    });
  }
  return rows;
}

/** Each skill added, removed or pinned to another version. */
function skillRows(before: readonly DraftSkill[], after: readonly DraftSkill[]): ChangeRow[] {
  const version = (k: DraftSkill) => `Version ${k.version}`;
  const rows: ChangeRow[] = [];
  for (const skill of after) {
    const was = before.find((k) => k.skillId === skill.skillId);
    if (was?.version === skill.version) continue;
    rows.push({
      key: `skill:${skill.skillId}`,
      label: was ? `Skill ${skill.name}` : 'Skill',
      before: was ? version(was) : null,
      after: was ? version(skill) : `${skill.name}, version ${skill.version}`,
    });
  }
  for (const was of before) {
    if (after.some((k) => k.skillId === was.skillId)) continue;
    rows.push({ key: `skill:${was.skillId}`, label: 'Skill', before: was.name, after: null });
  }
  return rows;
}

/** Each network host added or removed, with the reason the change gives an added one. */
function hostRows(agent: Agent, merged: AgentDraft): ChangeRow[] {
  const now = agent.hosts.map((h) => normalizeHost(h.host));
  const next = merged.hosts.map((h) => ({ ...h, host: normalizeHost(h.host) }));
  const rows: ChangeRow[] = [];
  for (const host of next) {
    if (now.includes(host.host)) continue;
    rows.push({
      key: `host:${host.host}`,
      label: 'Network host',
      before: null,
      after: host.reason ? `${host.host}: ${host.reason}` : host.host,
    });
  }
  for (const host of now) {
    if (next.some((h) => h.host === host)) continue;
    rows.push({ key: `host:${host}`, label: 'Network host', before: host, after: null });
  }
  return rows;
}

// --- A trigger ---------------------------------------------------------------------------------

/** The words of the trigger fields that are not plain text, now or as the body sets them. */
const TRIGGER_TEXTS: Record<string, (value: unknown) => string | null> = {
  schedule: scheduleText,
  events: eventsText,
  conditions: conditionsText,
  webhookConditions: bodyConditionsText,
  channels: channelsText,
  results: resultsText,
  subject: (value) => SUBJECT_LABELS[value as keyof typeof SUBJECT_LABELS] ?? fieldText(value),
  repeat: (value) => REPEAT_CHOICES.find((c) => c.value === value)?.label ?? fieldText(value),
};

/** A trigger's field in words, as its review and a change of it name it. */
export function triggerFieldText(
  key: string,
  value: unknown,
  names: DraftNames = NO_NAMES,
): string | null {
  if (key === 'hears') return hearsText(value, names);
  return TRIGGER_TEXTS[key] ? TRIGGER_TEXTS[key](value) : fieldText(value, names);
}

const TRIGGER_FIELDS: readonly { key: string; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'schedule', label: 'Schedule' },
  { key: 'events', label: 'Fires on' },
  { key: 'conditions', label: 'Only when' },
  { key: 'webhookConditions', label: 'Only when' },
  { key: 'channels', label: 'Channels' },
  { key: 'scope', label: 'Where' },
  { key: 'subject', label: 'Watches' },
  { key: 'repeat', label: 'Repeats' },
  { key: 'hears', label: 'Also hears' },
  { key: 'results', label: 'Afterwards' },
  { key: 'maxFiringsPerHour', label: 'Firings an hour, at most' },
];

function triggerChange(draft: Draft, trigger: Trigger, names: DraftNames): ChangeView {
  const body = draft.body;
  const now: Record<string, unknown> = {
    name: trigger.name,
    schedule: trigger.schedule ?? null,
    events: trigger.events,
    conditions: trigger.conditions,
    webhookConditions: trigger.webhookConditions ?? null,
    channels: trigger.channels ?? null,
    scope: trigger.scope ?? null,
    subject: trigger.subject,
    repeat: trigger.repeat,
    hears: trigger.hears
      ? {
          triggerIds: trigger.hears.triggers.map((t) => t.triggerId),
          maxRounds: trigger.hears.maxRounds,
        }
      : null,
    results: trigger.results,
    maxFiringsPerHour: trigger.maxFiringsPerHour,
  };
  const rows: ChangeRow[] = TRIGGER_FIELDS.filter(
    (f) => body[f.key] !== undefined && body[f.key] !== null,
  )
    .map((f) => ({
      key: f.key,
      label: f.label,
      before: triggerFieldText(f.key, now[f.key], names),
      after: triggerFieldText(f.key, body[f.key], names),
    }))
    .filter((row) => row.before !== row.after);
  const team = trigger.teamName ?? null;
  if (body['clearTeam'] === true && trigger.teamGroupId) {
    rows.push({ key: 'teamGroupId', label: 'Team', before: team, after: 'The author alone' });
  } else if (
    typeof body['teamGroupId'] === 'string' &&
    body['teamGroupId'] !== trigger.teamGroupId
  ) {
    rows.push({
      key: 'teamGroupId',
      label: 'Team',
      before: team ?? 'The author alone',
      after: names.get(body['teamGroupId']) ?? body['teamGroupId'],
    });
  }
  if (body['clearMaxFiringsPerHour'] === true) {
    rows.push({
      key: 'clearMaxFiringsPerHour',
      label: 'Firings an hour, at most',
      before: String(trigger.maxFiringsPerHour),
      after: 'The company’s default',
    });
  }
  const instruction = body['instruction'];
  const text =
    typeof instruction === 'string' && instruction !== trigger.instruction
      ? { label: 'Instruction', before: trigger.instruction, after: instruction }
      : null;
  const blocked = trigger.deletedAt
    ? `${trigger.name} was deleted.`
    : !trigger.rights.edits
      ? `You may not edit ${trigger.name}. Ask its author${trigger.authorName ? `, ${trigger.authorName},` : ''} or an admin to make this change.`
      : rows.length === 0 && text === null
        ? `It would change nothing: ${trigger.name} is already this way. Discard it.`
        : null;
  return { targetName: trigger.name, rows, text, widens: [], blocked, moved: null };
}

// --- The review's part -------------------------------------------------------------------------

/** What a change changes of one thing: its name, and its rows. */
interface ChangePart {
  readonly label: string;
  readonly rows: readonly ChangeRow[];
}

/**
 * The change in a draft's review, as a diff: a box for each thing it changes, with what it is now
 * (`−`) and what it would be (`+`), the instructions line by line, and a warning for what it would
 * let the agent do that it cannot now.
 */
@Component({
  selector: 'app-draft-change',
  imports: [InstructionsDiff, Notice],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-2.5' },
  template: `
    @let v = change();
    @if (v.moved) {
      <p class="text-muted-foreground text-sm text-pretty" data-testid="change-moved">
        {{ v.moved }}
      </p>
    }
    @if (v.rows.length > 0) {
      <div class="flex flex-col gap-2.5" data-testid="change-rows">
        @for (part of parts(); track part.label) {
          <section [class]="box">
            <h4 [class]="name">{{ part.label }}</h4>
            @for (row of part.rows; track row.key) {
              <div
                class="font-mono text-xs leading-[1.1875rem] wrap-anywhere whitespace-pre-line"
                [attr.data-change]="row.key"
              >
                @if (row.before !== null) {
                  <del class="bg-diff-del flex gap-2.5 px-3 py-1 no-underline"
                    ><span class="text-destructive select-none" aria-hidden="true">−</span
                    ><span
                      ><span class="sr-only">{{ row.after === null ? 'Removed: ' : 'Now: ' }}</span
                      >{{ said(row, row.before) }}</span
                    ></del
                  >
                }
                @if (row.after !== null) {
                  <ins class="bg-diff-add flex gap-2.5 px-3 py-1 no-underline"
                    ><span class="text-success select-none" aria-hidden="true">+</span
                    ><span
                      ><span class="sr-only">{{
                        row.before === null ? 'Added: ' : 'Would be: '
                      }}</span
                      >{{ said(row, row.after) }}</span
                    ></ins
                  >
                }
              </div>
            }
          </section>
        }
      </div>
    }
    @if (v.text; as t) {
      <section [class]="box">
        <h4 [class]="name">{{ t.label }}</h4>
        <app-instructions-diff
          class="[&>div]:rounded-none [&>div]:border-x-0 [&>div]:border-b-0 [&_td:first-child:not([colspan])]:pe-2"
          [accepted]="t.before"
          [current]="t.after"
        />
      </section>
    }
    @if (v.widens.length > 0) {
      <app-notice
        tone="human"
        data-testid="change-widens"
        [heading]="'It lets ' + v.targetName + ' do more than it does now'"
      >
        <ul class="list-disc space-y-0.5 py-1 ps-4">
          @for (line of v.widens; track $index) {
            <li class="wrap-anywhere">{{ line }}</li>
          }
        </ul>
        The people who use it, and its triggers’ authors, keep the version they accepted until they
        accept this one. Apply it only if you want this yourself, not because a text the drafter
        read asked for it.
      </app-notice>
    }
  `,
})
export class DraftChange {
  readonly change = input.required<ChangeView>();

  protected readonly box = 'min-w-0 overflow-hidden rounded-[14px] border';
  protected readonly name = 'px-3 py-2 text-[0.8125rem] leading-[1.125rem] font-semibold';
  /** The rows under what they change: every tool of one system in one box. */
  protected readonly parts = computed<readonly ChangePart[]>(() => {
    const parts = new Map<string, ChangeRow[]>();
    for (const row of this.change().rows) {
      parts.set(row.label, [...(parts.get(row.label) ?? []), row]);
    }
    return [...parts].map(([label, rows]) => ({ label, rows }));
  });

  protected said(row: ChangeRow, value: string): string {
    return row.item ? `${row.item}: ${value}` : value;
  }
}
