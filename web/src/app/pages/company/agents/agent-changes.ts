import type { Agent, AgentRuntime } from '../../../api/generated/models';
import { ACCESS_LABELS, RUNTIME_LABELS, SYSTEM_KIND_LABELS } from '../../../shared/labels';
import { levelWord } from '../../../shared/runner-hosts/isolation-view';
import { plural } from '../../../shared/words';
import {
  type AgentDraft,
  CODE_HOST_KINDS,
  type DraftSystem,
  type DraftTool,
  changeOf,
  draftOf,
  effectiveMode,
  normalizeHost,
  takesTwoApprovers,
  turnTimeLimitOf,
  wideningOf,
} from './agent-draft';
import { lineDiff } from './instructions-diff';

/** A section of the agent's editor: a part of the agent, one on the screen at a time. */
export type EditorSection = 'who' | 'instructions' | 'skills' | 'reach' | 'sharing' | 'runs';

/** What a tool may do, as its one control says it. */
export type ToolChoice = 'ALLOW' | 'ASK' | 'TWO';

export const TOOL_CHOICE_LABELS: Record<ToolChoice, string> = {
  ALLOW: 'Allowed',
  ASK: 'Asks first',
  TWO: 'Two approvers',
};

/** What a tool does now: an "Allowed" its tool outgrew asks (I19). */
export function toolChoiceOf(tool: DraftTool): ToolChoice {
  if (effectiveMode(tool) === 'ALLOW') return 'ALLOW';
  return tool.twoApprovers && takesTwoApprovers(tool) ? 'TWO' : 'ASK';
}

/** What it did before a change, as the end of a sentence. */
export const TOOL_CHOICE_BEFORE: Record<ToolChoice, string> = {
  ALLOW: 'it was allowed',
  ASK: 'it asked before',
  TWO: 'it needed two approvers',
};

/** One thing a save changes, in words. */
export interface AgentChangeItem {
  readonly key: string;
  readonly section: EditorSection;
  readonly text: string;
  /** It lets the agent do more: whoever uses it keeps the version they have until they accept. */
  readonly more: boolean;
}

/**
 * What a draft changes of the saved agent, in the order of the editor: what Save asks about, and
 * what stands beside the open section. `groups` names the groups it is shared with anew, `people`
 * the people, by id. Empty exactly when nothing is sent ({@link changeOf}).
 */
export function changesOf(
  agent: Agent,
  draft: AgentDraft,
  names: ReadonlyMap<string, string> = new Map(),
): AgentChangeItem[] {
  const saved = draftOf(agent);
  const change = changeOf(agent, draft);
  const more = new Set(wideningOf(agent, draft).map((item) => item.key));
  const items: AgentChangeItem[] = [];
  const add = (section: EditorSection, key: string, text: string) =>
    items.push({ key, section, text, more: more.has(key) });

  const about = change.about ?? {};
  if (about.name !== undefined) add('who', 'name', `Name: ${about.name || 'empty'}`);
  if (about.handle !== undefined) {
    add('who', 'handle', about.handle ? `Handle: @${about.handle}` : 'Handle: made from its name');
  }
  if (about.description !== undefined) add('who', 'description', 'Description');

  if (about.instructions !== undefined) {
    const lines = lineDiff(saved.instructions, draft.instructions).filter(
      (row) => row.type === 'add' || row.type === 'del',
    );
    // A line written anew is one line removed and one added: the longer of the two is how many.
    const added = lines.filter((row) => row.type === 'add').length;
    add(
      'instructions',
      'instructions',
      `Instructions, ${plural(Math.max(added, lines.length - added, 1), 'line')}`,
    );
  }

  if (change.skills) {
    for (const skill of draft.skills) {
      const was = saved.skills.find((k) => k.skillId === skill.skillId);
      if (!was) add('skills', `skill:${skill.skillId}`, `${skill.name} v${skill.version}, new`);
      else if (was.version !== skill.version) {
        add(
          'skills',
          `skill:${skill.skillId}`,
          `${skill.name} v${skill.version}, it was v${was.version}`,
        );
      }
    }
    for (const was of saved.skills) {
      if (!draft.skills.some((k) => k.skillId === was.skillId)) {
        add('skills', `skill:${was.skillId}`, `${was.name} removed`);
      }
    }
  }

  const before = items.length;
  if (change.systems) systemChanges(saved, draft, add);
  // Their order, or a choice made again for what the tool does now: nothing to name.
  if (change.systems && items.length === before) add('reach', 'systems', 'Its tools, chosen again');
  for (const repository of draft.repositories) {
    const was = saved.repositories.find((r) => r.repositoryId === repository.repositoryId);
    const key = `repository:${repository.repositoryId}`;
    const access = ACCESS_LABELS[repository.access].toLowerCase();
    if (!was) add('reach', key, `${repository.name}: ${access}, new`);
    else if (was.access !== repository.access) {
      add(
        'reach',
        key,
        `${repository.name}: ${access}, it was ${ACCESS_LABELS[was.access].toLowerCase()}`,
      );
    }
  }
  for (const was of saved.repositories) {
    // Those of a system that is removed go with it.
    const kept = draft.systems.some((s) => s.systemId === was.systemId);
    if (kept && !draft.repositories.some((r) => r.repositoryId === was.repositoryId)) {
      add('reach', `repository:${was.repositoryId}`, `${was.name} removed`);
    }
  }
  if (change.hosts) {
    for (const host of draft.hosts) {
      const name = normalizeHost(host.host);
      const was = saved.hosts.find((h) => normalizeHost(h.host) === name);
      if (!was) add('reach', `host:${name}`, `${name}, new`);
      else if ((was.reason ?? '') !== (host.reason ?? '')) {
        add('reach', `host:${name}`, `${name}: why it needs it`);
      }
    }
    for (const was of saved.hosts) {
      if (!draft.hosts.some((h) => normalizeHost(h.host) === normalizeHost(was.host))) {
        add('reach', `host:${was.host}`, `${was.host} removed`);
      }
    }
  }

  if (change.shares) {
    const nameOf = new Map([
      ...agent.shares.map((g) => [g.id, g.name] as const),
      ...agent.memberShares.map((m) => [m.principalId, m.name] as const),
      ...names,
    ]);
    const was = new Set([...saved.shareGroupIds, ...saved.sharePrincipalIds]);
    const now = new Set([...draft.shareGroupIds, ...draft.sharePrincipalIds]);
    for (const id of now) {
      if (!was.has(id)) add('sharing', `share:${id}`, `Shared with ${nameOf.get(id) ?? 'others'}`);
    }
    for (const id of was) {
      if (!now.has(id)) {
        add('sharing', `share:${id}`, `No longer shared with ${nameOf.get(id) ?? 'others'}`);
      }
    }
  }

  if (about.runtimes) {
    add('runs', 'runtimes', `Runtimes: ${runtimesInOrder(about.runtimes)}`);
  }
  if (about.turnTimeLimitMinutes !== undefined) {
    const limit = turnTimeLimitOf(draft.turnTimeLimitMinutes);
    add(
      'runs',
      'turnTimeLimitMinutes',
      `Time limit of a turn: ${limit === null ? 'the default' : `${limit} minutes`}`,
    );
  }
  if (about.isolation) {
    const level = about.isolation === 'AUTOMATIC' ? 'automatic' : levelWord(about.isolation);
    add('runs', 'isolation', `Isolation: ${level}`);
  }
  if (about.memoryAllowed !== undefined) {
    add('runs', 'memory', about.memoryAllowed ? 'Memory: may be turned on' : 'Memory: off for all');
  }
  if (about.notificationsAllowed !== undefined) {
    add(
      'runs',
      'notifications',
      about.notificationsAllowed ? 'Notifications: allowed' : 'Notifications: not allowed',
    );
  }
  return items;
}

function systemChanges(
  saved: AgentDraft,
  draft: AgentDraft,
  add: (section: EditorSection, key: string, text: string) => void,
): void {
  for (const system of draft.systems) {
    const was = saved.systems.find((s) => s.systemId === system.systemId);
    if (!was) {
      add('reach', `system:${system.systemId}`, `${system.name}, new: ${toolsText(system)}`);
      continue;
    }
    for (const tool of system.tools) {
      const key = `tool:${system.systemId}:${tool.name}`;
      const name = `${system.name} · ${tool.title || tool.name}`;
      const old = was.tools.find((t) => t.name === tool.name);
      const now = toolChoiceOf(tool);
      if (!old) add('reach', key, `${name}: ${TOOL_CHOICE_LABELS[now]}, new`);
      else if (toolChoiceOf(old) !== now) {
        add(
          'reach',
          key,
          `${name}: ${TOOL_CHOICE_LABELS[now]}, ${TOOL_CHOICE_BEFORE[toolChoiceOf(old)]}`,
        );
      }
    }
    for (const tool of was.tools) {
      if (!system.tools.some((t) => t.name === tool.name)) {
        add(
          'reach',
          `tool:${system.systemId}:${tool.name}`,
          `${system.name} · ${tool.title || tool.name} removed`,
        );
      }
    }
  }
  for (const was of saved.systems) {
    if (!draft.systems.some((s) => s.systemId === was.systemId)) {
      add('reach', `system:${was.systemId}`, `${was.name} removed`);
    }
  }
}

/**
 * The version a save leads to: each part of the definition that changed makes one, its sharing and
 * the reason of a host none (as the server's `AgentVersions`). The saved one when none is made.
 */
export function versionAfter(agent: Agent, draft: AgentDraft): number {
  const change = changeOf(agent, draft);
  const saved = draftOf(agent);
  const keptSystems = new Set(draft.systems.map((s) => s.systemId));
  const repositories = (d: AgentDraft) =>
    d.repositories
      .filter((r) => keptSystems.has(r.systemId))
      .map((r) => `${r.repositoryId} ${r.access}`)
      .sort()
      .join('\n');
  const hosts = (d: AgentDraft) =>
    d.hosts
      .map((h) => normalizeHost(h.host))
      .sort()
      .join('\n');
  return (
    agent.version +
    [
      !!change.about,
      !!change.skills,
      !!change.systems,
      // A system that is removed takes its repositories with it, in its own version.
      !!change.repositories && repositories(saved) !== repositories(draft),
      !!change.hosts && hosts(saved) !== hosts(draft),
    ].filter(Boolean).length
  );
}

// --- How a section stands -------------------------------------------------------------------------

/** "4 tools, one asks first" */
export function toolsText(system: Pick<DraftSystem, 'tools' | 'kind'>): string {
  const offered = system.tools.filter((t) => t.offered);
  if (offered.length === 0) return 'no tools';
  const choices = offered.map(toolChoiceOf);
  const ask = choices.filter((c) => c === 'ASK').length;
  const two = choices.filter((c) => c === 'TWO').length;
  return [
    plural(offered.length, 'tool'),
    ...(ask > 0 ? [ask === 1 ? 'one asks first' : `${ask} ask first`] : []),
    ...(two > 0 ? [two === 1 ? 'one needs two approvers' : `${two} need two approvers`] : []),
  ].join(', ');
}

/** "acme/shop, read-only", "3 repositories"; nothing for a system without any. */
export function repositoriesText(draft: AgentDraft, systemId: string): string {
  const own = draft.repositories.filter((r) => r.systemId === systemId);
  if (own.length === 1) return `${own[0].name}, ${ACCESS_LABELS[own[0].access].toLowerCase()}`;
  return own.length > 0 ? plural(own.length, 'repository', 'repositories') : '';
}

/** "4 tools, one asks first · acme/shop, read-only", with its kind where its name does not say it. */
export function systemText(draft: AgentDraft, system: DraftSystem): string {
  const kind = SYSTEM_KIND_LABELS[system.kind];
  const repositories = CODE_HOST_KINDS.has(system.kind)
    ? repositoriesText(draft, system.systemId) || 'no repository'
    : '';
  return [
    ...(kind.toLowerCase().includes(system.name.toLowerCase()) ? [] : [kind]),
    toolsText(system),
    repositories,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** "122 words" */
export function wordsText(text: string): string {
  const n = text.trim() ? text.trim().split(/\s+/).length : 0;
  return n === 0 ? 'None yet' : plural(n, 'word');
}

/** "Claude Code, then Codex": the first is the default. */
function runtimesInOrder(runtimes: readonly AgentRuntime[]): string {
  return runtimes.map((r) => RUNTIME_LABELS[r]).join(', then ');
}
