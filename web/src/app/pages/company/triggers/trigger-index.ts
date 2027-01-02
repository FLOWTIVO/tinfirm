import type { Agent, AgentWidening, Trigger, TriggerChoice } from '../../../api/generated/models';
import {
  PROJECT_KINDS,
  type SettingsDraft,
  type SettingsErrors,
  type SettingsField,
  settingsSystemRows,
  toolChoice,
} from '../../../shared/agent-settings-model';
import type { SettingsPart } from '../../../shared/agent-settings-form';
import { EFFORT_LABELS, RUNTIME_LABELS } from '../../../shared/labels';
import type { Tone } from '../../../shared/place/state-text';
import { capitalised, joinWords, plural } from '../../../shared/words';
import { eventsOf, type TriggerDraft } from './trigger-draft';
import { whenWords } from './trigger-rule';

/** How each section of the trigger editor stands, in a few words: the lines of its index. */

export interface IndexValue {
  readonly value: string;
  /** `human`: the reader has to choose something here before the trigger can be saved. */
  readonly tone?: Tone;
}

const toPick = (value: string): IndexValue => ({ value, tone: 'human' });

/** "An issue in SHOP is created", "Every Monday at 09:00, Europe/Prague". */
export function whenValue(d: TriggerDraft, systemName: string | null): IndexValue {
  if (d.source !== 'SCHEDULE' && !d.systemId) return toPick('Pick where it happens');
  if (d.source === 'SCHEDULE' && !d.schedule.cron.trim()) return toPick('Pick when it starts');
  return {
    value: whenWords({
      source: d.source,
      systemName,
      events: eventsOf(d),
      subject: d.subject,
      scope: d.scope,
      schedule: d.schedule,
    }),
  };
}

export function agentValue(d: TriggerDraft, agentName: string | null): IndexValue {
  if (!d.agentId) return toPick('Pick the agent');
  if (!d.instruction.trim()) return toPick(`${agentName ?? 'The agent'}: say what it should do`);
  return { value: agentName ?? 'Its agent' };
}

/** "You", "svc-reader and you, paid from svc-reader’s budget". */
export function accountsValue(
  d: TriggerDraft,
  of: {
    readonly choices: readonly TriggerChoice[];
    readonly saved: Trigger | null;
    readonly author: string | null;
  },
): IndexValue {
  if (!d.agentId) return { value: 'Pick the agent first' };
  const named = (principalId: string | null | undefined, name: string | null | undefined) =>
    principalId && principalId === of.author ? 'you' : (name ?? 'an account');
  const holders = d.accounts.map((row) => {
    const choice = of.choices.find((c) =>
      c.systems.some((s) => s.systemId === row.systemId && s.accountId === row.accountId),
    );
    const kept = of.saved?.accounts.find((a) => a.accountId === row.accountId);
    return choice
      ? named(choice.principalId, choice.name)
      : named(kept?.holderPrincipalId, kept?.holderName);
  });
  const acts = [...new Set(holders)];
  if (!d.payerPrincipalId) return toPick('Pick who it acts as and who pays');
  const payer = named(
    d.payerPrincipalId,
    of.choices.find((c) => c.principalId === d.payerPrincipalId)?.name ??
      (of.saved?.payer?.principalId === d.payerPrincipalId ? of.saved?.payer?.name : null),
  );
  const same = acts.length === 1 && acts[0] === payer;
  const text = joinWords(acts) || 'No account';
  const pays = payer === 'you' ? 'your budget' : `${payer}’s budget`;
  // Only the editor's own words start with a capital: a name stays as it is.
  const start = acts[0] === 'you' ? capitalised(text) : text;
  return { value: same ? start : `${start}, paid from ${pays}` };
}

/** "Analysts, comments after a review, at most 30 an hour". */
export function resultsValue(d: TriggerDraft, teamName: string | null): IndexValue {
  const tracker = d.source === 'TRACKER';
  const actions = d.results.onSuccess.length + d.results.onFailure.length;
  return {
    value: [
      d.teamGroupId ? (teamName ?? 'A team') : 'Only you',
      ...(tracker && d.results.comment
        ? [d.results.review ? 'comments after a review' : 'comments on the issue']
        : d.results.review
          ? ['reviews each result']
          : []),
      ...(tracker && actions ? [plural(actions, 'action')] : []),
      ...(d.shadow && d.source !== 'CHANNEL' ? ['starts in shadow mode'] : []),
    ].join(', '),
  };
}

/** A budget pays for a named model only: the settings need one until a subscription pays. */
export function modelMissing(settings: SettingsDraft): boolean {
  return settings.modelAccess !== 'SUBSCRIPTION' && !settings.model;
}

/** A row of "Narrowed for its runs": one part of the settings, which opens in a panel. */
export interface NarrowedRow extends IndexValue {
  readonly part: SettingsPart;
  readonly name: string;
  readonly icon: string;
}

/** Which part of the settings a field of a refused save stands in. */
const PART_OF: Record<SettingsField, SettingsPart> = {
  runtime: 'payer',
  payer: 'payer',
  model: 'model',
  instructions: 'instructions',
  repositories: 'start',
  systems: 'systems',
  ownServers: 'servers',
  skills: 'skills',
};

/** The part of the settings a refused save names first. */
export function failedPart(errors: SettingsErrors): SettingsPart | null {
  const field = (Object.keys(errors) as SettingsField[]).find((f) => errors[f]);
  return field ? PART_OF[field] : null;
}

/** "GitHub asks before every write", "Jira off", "2 GitHub tools changed". */
function systemChanges(agent: Agent, settings: SettingsDraft, widening: AgentWidening | null) {
  return settingsSystemRows(agent, widening).flatMap((row) => {
    if (settings.systemsOff.includes(row.systemId)) return [`${row.name} off`];
    const changed = row.tools.filter((t) => toolChoice(settings, row.systemId, t.name) !== '');
    if (!changed.length) return [];
    const writes = row.tools.filter((t) => t.effect !== 'READ');
    const asks = (name: string, mode: string) =>
      mode === 'ASK' || toolChoice(settings, row.systemId, name).startsWith('ASK');
    const onlyAsks = changed.every(
      (t) => t.effect !== 'READ' && toolChoice(settings, row.systemId, t.name).startsWith('ASK'),
    );
    return onlyAsks && writes.every((t) => asks(t.name, t.agentMode))
      ? [`${row.name} asks before every write`]
      : [`${plural(changed.length, `${row.name} tool`)} changed`];
  });
}

/**
 * The parts of the trigger's settings of its agent, each with what it changes: "As the agent" while
 * it changes nothing. A part the agent has nothing of is left out.
 */
export function narrowedRows(
  settings: SettingsDraft,
  agent: Agent,
  widening: AgentWidening | null,
  errors: SettingsErrors,
): NarrowedRow[] {
  const failed = failedPart(errors);
  const row = (
    part: SettingsPart,
    name: string,
    icon: string,
    changes: readonly string[] | string,
    none = 'As the agent',
  ): NarrowedRow => {
    const value = typeof changes === 'string' ? changes : changes.join(', ');
    return {
      part,
      name,
      icon,
      value: failed === part ? (Object.values(errors).find(Boolean) ?? '') : value || none,
      tone: failed === part ? 'fail' : value ? 'agent' : 'muted',
    };
  };
  const on = (off: readonly string[], all: number) =>
    off.length ? [`${all - off.length} of ${plural(all, 'skill')} on`] : [];
  const places = [
    ...settings.defaultRepositoryIds.map(
      (id) => agent.repositories.find((r) => r.repositoryId === id)?.name ?? 'A repository',
    ),
    ...settings.defaultProjects.map((p) => p.key),
  ];
  const model = row('model', 'Model and effort', 'lucideBrain', [
    ...(settings.model ? [settings.model] : []),
    ...(settings.effort !== 'DEFAULT' ? [EFFORT_LABELS[settings.effort].toLowerCase()] : []),
  ]);
  const subscription = settings.modelAccess === 'SUBSCRIPTION';
  return [
    model.tone !== 'fail' && modelMissing(settings)
      ? { ...model, value: 'Pick the model: a budget pays for a named one', tone: 'human' }
      : model,
    row('systems', 'Systems and tools', 'lucidePlug', systemChanges(agent, settings, widening)),
    row('memory', 'Memory', 'lucideNotebookPen', settings.memory ? 'Memory on' : '', 'Off'),
    ...(agent.skills.length
      ? [row('skills', 'Skills', 'lucideBookOpen', on(settings.skillsOff, agent.skills.length))]
      : []),
    ...(agent.repositories.length || agent.systems.some((s) => PROJECT_KINDS.has(s.kind))
      ? [row('start', 'Repositories and projects', 'lucideFolderGit2', places)]
      : []),
    row(
      'servers',
      'Your own MCP servers',
      'lucideServer',
      settings.ownServers.length ? plural(settings.ownServers.length, 'own server') : '',
      'None',
    ),
    row(
      'retries',
      'Retries by itself',
      'lucideRotateCw',
      settings.autoRetry ? 'Retries by itself' : '',
      'Off',
    ),
    row('payer', 'Runtime and who pays', 'lucideWallet', [
      ...(settings.runtime ? [RUNTIME_LABELS[settings.runtime]] : []),
      ...(subscription ? ['your subscription pays'] : []),
    ]),
  ];
}

/** What the settings change, in words; empty while all is as the agent. */
export function narrowedChanges(rows: readonly NarrowedRow[]): string[] {
  return rows.filter((row) => row.tone === 'agent').map((row) => row.value);
}

export function narrowedValue(rows: readonly NarrowedRow[]): IndexValue {
  if (!rows.length) return { value: 'Pick the agent first' };
  if (rows.some((row) => row.tone === 'human')) return toPick('Pick the model');
  const changes = narrowedChanges(rows).length;
  return { value: changes ? plural(changes, 'change') : 'As the agent' };
}
