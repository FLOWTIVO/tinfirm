import type { Agent, ModelSubscription } from '../../../api/generated/models';
import type { SettingsPart } from '../../../shared/agent-settings-form';
import {
  payerOptions,
  payerValue,
  PROJECT_KINDS,
  runtimeOf,
  type SettingsDraft,
  settingsRequest,
  settingsSystemRows,
  toolChoice,
} from '../../../shared/agent-settings-model';
import { EFFORT_LABELS, RUNTIME_LABELS } from '../../../shared/labels';
import type { IndexItem } from '../../../shared/place/section-index';
import { joinWords, plural } from '../../../shared/words';

/** What the index of the settings says besides the settings: what the page has read. */
export interface SettingsFacts {
  readonly subscriptions: readonly ModelSubscription[];
  /** How many notes the agent keeps of the reader; null while unknown. */
  readonly notes: number | null;
  /** The names of the reader's own MCP servers, by id. */
  readonly ownServers: ReadonlyMap<string, string>;
}

/** The parts that differ: the same order as the index. */
export function changedParts(saved: SettingsDraft, draft: SettingsDraft): SettingsPart[] {
  const a = settingsRequest(saved);
  const b = settingsRequest(draft);
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  const sorted = (list: readonly unknown[] | null | undefined) =>
    (list ?? []).map((item) => JSON.stringify(item)).sort();
  const sameSet = (x?: readonly unknown[] | null, y?: readonly unknown[] | null) =>
    same(sorted(x), sorted(y));
  const parts: [SettingsPart, boolean][] = [
    ['model', a.model === b.model && a.effort === b.effort],
    [
      'payer',
      a.runtime === b.runtime &&
        a.modelAccess === b.modelAccess &&
        same(a.subscription, b.subscription),
    ],
    ['instructions', a.instructions === b.instructions],
    ['systems', sameSet(a.systemsOff, b.systemsOff) && sameSet(a.toolModes, b.toolModes)],
    ['skills', sameSet(a.skillsOff, b.skillsOff)],
    [
      'start',
      sameSet(a.defaultRepositoryIds, b.defaultRepositoryIds) &&
        sameSet(a.defaultProjects, b.defaultProjects),
    ],
    ['servers', sameSet(a.ownServers, b.ownServers)],
    ['memory', a.memory === b.memory],
    ['retries', a.autoRetry === b.autoRetry],
  ];
  return parts.filter(([, unchanged]) => !unchanged).map(([part]) => part);
}

/** Which systems are off and which tools stricter for the reader than the agent has them. */
function systemsText(draft: SettingsDraft, agent: Agent): string {
  if (agent.systems.length === 0) return 'It uses none';
  const rows = settingsSystemRows(agent, null);
  const off = rows.filter((s) => draft.systemsOff.includes(s.systemId)).map((s) => s.name);
  const tools = rows
    .filter((s) => !draft.systemsOff.includes(s.systemId))
    .flatMap((s) =>
      s.tools
        .map((t) => ({ title: t.title, choice: toolChoice(draft, s.systemId, t.name) }))
        .filter((t) => t.choice !== ''),
    );
  const does = { ASK: 'asks first', ASK_TWO: 'asks two approvers', OFF: 'is off', '': '' };
  const parts = [
    ...(off.length > 0 ? [`${joinWords(off)} ${off.length === 1 ? 'is' : 'are'} off`] : []),
    ...(tools.length === 1 ? [`“${tools[0].title}” ${does[tools[0].choice]}`] : []),
    ...(tools.length > 1 ? [`${tools.length} tools stricter than the agent`] : []),
  ];
  return parts.join(', ') || 'As the agent says';
}

/** The repositories and projects a new conversation starts with. */
function startText(draft: SettingsDraft, agent: Agent): string {
  const repositories = agent.repositories
    .filter((r) => draft.defaultRepositoryIds.includes(r.repositoryId))
    .map((r) => r.name);
  const projects = draft.defaultProjects.map((p) => p.key);
  const names = [...repositories, ...projects];
  if (names.length === 0) {
    return agent.repositories.length > 0
      ? 'Starts with every repository'
      : 'Starts with no project';
  }
  return `Starts with ${names.length > 3 ? plural(names.length, 'place') : joinWords(names)}`;
}

/** The reader's settings in short, a line for each part: the index of My settings. */
export function settingsIndex(
  agent: Agent,
  draft: SettingsDraft,
  changed: ReadonlySet<SettingsPart>,
  facts: SettingsFacts,
): IndexItem[] {
  const payer = payerOptions(facts.subscriptions, runtimeOf(draft, agent), draft).find(
    (o) => o.value === payerValue(draft),
  );
  const effort =
    draft.effort === 'DEFAULT'
      ? 'its default effort'
      : `${EFFORT_LABELS[draft.effort].toLowerCase()} effort`;
  const added = draft.instructions.trim().split('\n')[0];
  const skills = agent.skills ?? [];
  const on = skills.filter((k) => !draft.skillsOff.includes(k.skillId)).length;
  const starts =
    agent.repositories.length > 0 || agent.systems.some((s) => PROJECT_KINDS.has(s.kind));
  const servers = draft.ownServers.map((s) => facts.ownServers.get(s.systemId) ?? 'one of yours');
  const notes = facts.notes === null ? '' : `, ${plural(facts.notes, 'note')}`;

  const items: (IndexItem & { readonly id: SettingsPart })[] = [
    {
      id: 'model',
      name: 'Model',
      icon: 'lucideBrainCircuit',
      value: `${draft.model.trim() || 'The runtime’s default'}, ${effort}`,
    },
    {
      id: 'payer',
      name: 'Who pays and runtime',
      icon: 'lucideCircleDollarSign',
      value: `${payer?.label ?? 'Your budget'}, ${RUNTIME_LABELS[runtimeOf(draft, agent)]}`,
    },
    {
      id: 'instructions',
      name: 'Added instructions',
      icon: 'lucideScrollText',
      value: added ? `“${added}”` : 'None',
    },
    {
      id: 'systems',
      name: 'Systems and tools',
      icon: 'lucidePlug',
      value: systemsText(draft, agent),
    },
  ];
  if (skills.length > 0) {
    items.push({
      id: 'skills',
      name: 'Skills',
      icon: 'lucideLibraryBig',
      value: on === skills.length ? `All ${on} on` : `${on} of ${skills.length} on`,
    });
  }
  if (starts) {
    items.push({
      id: 'start',
      name: 'Repositories and projects',
      icon: 'lucideFolderGit2',
      value: startText(draft, agent),
    });
  }
  items.push(
    {
      id: 'servers',
      name: 'Your own MCP servers',
      icon: 'lucideServer',
      value: servers.length > 0 ? joinWords(servers) : 'None added',
    },
    {
      id: 'memory',
      name: 'Memory',
      icon: 'lucideBrain',
      value:
        agent.memoryAllowed === false
          ? `Its editor does not allow it${notes}`
          : `${draft.memory ? 'On' : 'Off'}${notes}`,
    },
  );
  return items.map((item) =>
    changed.has(item.id) ? { ...item, value: 'Changed, not saved', tone: 'good' as const } : item,
  );
}
