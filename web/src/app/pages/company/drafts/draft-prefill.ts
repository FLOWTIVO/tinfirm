import type {
  AgentCreateRequest,
  AgentSettings,
  AgentSettingsRequest,
  AgentSkillInput,
  AgentSystemInput,
  AgentToolInput,
  Draft,
  SystemKind,
  SystemTool,
  Trigger,
  TriggerConditionGroup,
  TriggerCreateRequest,
  TriggerScheduleInput,
  TriggerUpdateRequest,
} from '../../../api/generated/models';
import {
  type AgentDraft,
  type DraftRepository,
  type DraftSkill,
  type DraftSystem,
  type DraftTool,
  EMPTY_DRAFT,
  toolsForNewSystem,
} from '../agents/agent-draft';
import type { DraftFacts } from './draft-reads';
import type { SettingsDraft } from '../../../shared/agent-settings-model';
import {
  defaultSettingsDraft,
  draftOf as triggerDraftOf,
  emptyConditionGroup,
  emptyDraft,
  subjectFor,
  type TriggerDraft,
} from '../triggers/trigger-draft';

/**
 * A draft's request as the forms of the real editors, for "Edit first" (ADR-0132): the person
 * adjusts in the agent or trigger editor what a model drafted, and its Save records the draft as
 * applied. The body comes from a model, so every part is read for what it is and left at the
 * editor's own default where it is missing or not what the request takes; the editor and the server
 * check the rest as they check anything typed there.
 */

const isText = (value: unknown): value is string => typeof value === 'string';
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter(isText) : []);
function records<T>(value: unknown): T[] {
  return Array.isArray(value)
    ? value.filter((v): v is T => typeof v === 'object' && v !== null)
    : [];
}

/** A tool as the body names it, with what its system says of it. */
export function draftedTool(
  input: AgentToolInput,
  served: readonly SystemTool[] | null,
): DraftTool {
  const tool = served?.find((t) => t.name === input.name);
  return {
    name: input.name,
    title: tool?.title ?? null,
    mode: input.mode === 'ALLOW' ? 'ALLOW' : 'ASK',
    effect: tool?.effect ?? null,
    offered: served === null || tool?.enabled === true,
    chosenForEffect: null,
    picked: null,
    twoApprovers: input.mode !== 'ALLOW' && input.twoApprovers === true,
  };
}

/**
 * A system the draft gives an agent that does not have it yet, as adding it in the agent editor
 * brings it: with the tools the draft lists, else with every tool it serves, reads allowed and
 * writes asking. Null when the person does not see it.
 */
export function draftedSystem(input: AgentSystemInput, facts: DraftFacts): DraftSystem | null {
  const system = facts.systems.find((s) => s.id === input.systemId);
  if (!system) return null;
  const served = facts.tools.get(system.id) ?? null;
  return {
    systemId: system.id,
    name: system.name,
    handle: system.handle,
    kind: system.kind,
    tools: Array.isArray(input.tools)
      ? records<AgentToolInput>(input.tools).map((t) => draftedTool(t, served))
      : toolsForNewSystem(served ?? []),
  };
}

/** A repository the body gives an agent; null when the person does not see it. */
export function draftedRepository(
  input: { repositoryId: string; access?: string },
  facts: DraftFacts,
): DraftRepository | null {
  const repository = facts.repositories.get(input.repositoryId);
  if (!repository) return null;
  return {
    repositoryId: repository.id,
    systemId: repository.systemId,
    name: repository.name,
    access: input.access === 'WRITE' ? 'WRITE' : 'READ',
  };
}

/** A skill the body gives an agent, at its version or the latest; null when they do not see it. */
export function draftedSkill(input: AgentSkillInput, facts: DraftFacts): DraftSkill | null {
  const skill = facts.skills.get(input.skillId);
  if (!skill) return null;
  return {
    skillId: skill.id,
    name: skill.name,
    description: skill.description,
    version: input.version ?? skill.latestVersion,
    latestVersion: skill.latestVersion,
    deleted: false,
  };
}

/** The new agent an AGENT draft describes, in the agent editor's form, over its `base`. */
export function agentPrefill(
  body: Draft['body'],
  facts: DraftFacts,
  base: AgentDraft = EMPTY_DRAFT,
): AgentDraft {
  const request = body as Partial<AgentCreateRequest>;
  const limit = request.turnTimeLimitMinutes;
  const runtimes = texts(request.runtimes) as AgentDraft['runtimes'];
  return {
    ...base,
    name: isText(request.name) ? request.name : '',
    handle: isText(request.handle) ? request.handle : '',
    description: isText(request.description) ? request.description : '',
    instructions: isText(request.instructions) ? request.instructions : '',
    runtimes: runtimes.length > 0 ? runtimes : base.runtimes,
    turnTimeLimitMinutes: typeof limit === 'number' && limit > 0 ? String(limit) : '',
    memoryAllowed: request.memoryAllowed !== false,
    notificationsAllowed: request.notificationsAllowed === true,
    isolation: request.isolation ?? base.isolation,
    systems: records<AgentSystemInput>(request.systems).flatMap(
      (input) => draftedSystem(input, facts) ?? [],
    ),
    repositories: records<{ repositoryId: string; access: string }>(request.repositories).flatMap(
      (input) => draftedRepository(input, facts) ?? [],
    ),
    hosts: records<{ host: string; reason?: string | null }>(request.hosts).map((h) => ({
      host: String(h.host),
      reason: h.reason ?? null,
    })),
    skills: records<AgentSkillInput>(request.skills).flatMap(
      (input) => draftedSkill(input, facts) ?? [],
    ),
    shareGroupIds: texts(request.shareGroupIds),
    sharePrincipalIds: texts(request.sharePrincipalIds),
  };
}

// --- A trigger -----------------------------------------------------------------------------------

const joined = (values: readonly string[] | null | undefined) => (values ?? []).join(', ');

function conditionsOf(value: unknown): TriggerDraft['conditions'] {
  return records<TriggerConditionGroup>(value).map((g) => ({
    ...emptyConditionGroup(),
    statuses: joined(g.statuses),
    notStatuses: joined(g.notStatuses),
    labels: joined(g.labels),
    notLabels: joined(g.notLabels),
    types: joined(g.types),
    notTypes: joined(g.notTypes),
    authors: g.authors ?? '',
  }));
}

/** A settings request, which may name a model or a runtime only, over the trigger editor's defaults. */
export function settingsPrefill(request: Partial<AgentSettingsRequest> | null): SettingsDraft {
  const none = defaultSettingsDraft();
  if (!request) return none;
  return {
    ...none,
    runtime: request.runtime ?? none.runtime,
    modelAccess: request.modelAccess ?? none.modelAccess,
    subscription: request.subscription ?? none.subscription,
    model: request.model ?? none.model,
    effort: request.effort ?? none.effort,
    instructions: request.instructions ?? none.instructions,
    memory: request.memory ?? none.memory,
    autoRetry: request.autoRetry ?? none.autoRetry,
    defaultRepositoryIds: request.defaultRepositoryIds ?? none.defaultRepositoryIds,
    defaultProjects: request.defaultProjects ?? none.defaultProjects,
    systemsOff: request.systemsOff ?? none.systemsOff,
    toolModes: request.toolModes ?? none.toolModes,
    ownServers: (request.ownServers ?? []).map((s) => ({
      systemId: s.systemId,
      name: null,
      tools: s.tools
        ? s.tools.map((t) => ({
            name: t.name,
            mode: t.mode,
            savedMode: null,
            chosenForEffect: null,
            picked: null,
          }))
        : null,
    })),
    skillsOff: request.skillsOff ?? none.skillsOff,
  };
}

/** The fields a new trigger's request and a change of one share, over `base`; an absent one stays. */
function definitionOver(base: TriggerDraft, body: TriggerUpdateRequest): TriggerDraft {
  const events = body.events
    ? records<{ event: string; value?: string | null }>(body.events)
    : null;
  const schedule = body.schedule as TriggerScheduleInput | null | undefined;
  return {
    ...base,
    name: body.name ?? base.name,
    instruction: body.instruction ?? base.instruction,
    events:
      events && base.source === 'TRACKER'
        ? events.map((e) => ({
            event: e.event as TriggerDraft['events'][number]['event'],
            value: e.value ?? '',
          }))
        : base.events,
    webhookEvents:
      events && base.source === 'WEBHOOK'
        ? events
            .map((e) => e.value ?? '')
            .filter(Boolean)
            .join(', ')
        : base.webhookEvents,
    subject: body.subject ?? base.subject,
    scope: body.scope ?? base.scope,
    conditions: body.conditions ? conditionsOf(body.conditions) : base.conditions,
    repeat: body.repeat ?? base.repeat,
    hears:
      body.hears && base.source === 'TRACKER'
        ? {
            triggers: (body.hears.triggerIds ?? []).map(
              (id) => base.hears.triggers.find((t) => t.id === id) ?? { id, name: null },
            ),
            maxRounds: body.hears.maxRounds ?? base.hears.maxRounds,
          }
        : base.hears,
    schedule: schedule
      ? {
          cron: schedule.cron,
          zone: schedule.zone,
          overlap: schedule.overlap ?? base.schedule.overlap,
          catchUp: schedule.catchUp ?? base.schedule.catchUp,
        }
      : base.schedule,
    channels: body.channels
      ? records<{ channelId: string; default?: boolean }>(body.channels).map((c) => ({
          channelId: c.channelId,
          name: base.channels.find((b) => b.channelId === c.channelId)?.name ?? null,
          default: c.default === true,
        }))
      : base.channels,
    webhookConditions: body.webhookConditions
      ? body.webhookConditions.map((c) => ({
          pointer: c.pointer,
          op: c.op,
          values: joined(c.values),
        }))
      : base.webhookConditions,
    teamGroupId: body.clearTeam === true ? null : (body.teamGroupId ?? base.teamGroupId),
    results: body.results
      ? {
          comment: body.results.comment === true,
          review: body.results.review === true,
          onSuccess: (body.results.onSuccess ?? []).map((a) => ({ ...a })),
          onFailure: (body.results.onFailure ?? []).map((a) => ({ ...a })),
        }
      : base.results,
    maxFiringsPerHour:
      body.clearMaxFiringsPerHour === true
        ? ''
        : body.maxFiringsPerHour != null
          ? String(body.maxFiringsPerHour)
          : base.maxFiringsPerHour,
  };
}

/**
 * The new trigger a TRIGGER draft describes, in the trigger editor's form, for a source system of
 * `kind`. The agent's version is the one the editor reads and shows. `choice` is whom it pays with:
 * a body without accounts then fills its table from that choice, as picking it in the editor does.
 */
export function triggerPrefill(body: Draft['body'], kind: SystemKind | null = null): TriggerDraft {
  const request = body as Partial<TriggerCreateRequest>;
  const base = emptyDraft();
  const accounts = records<TriggerDraft['accounts'][number]>(request.accounts);
  const payer = request.payerPrincipalId || null;
  const filled = definitionOver(
    {
      ...base,
      source: request.source ?? base.source,
      systemId: request.systemId ?? null,
      // What a request without them saves as, not what an empty form starts with.
      events: [],
      subject: 'ANY',
      agentId: request.agentId ?? null,
      agentVersion: null,
      accounts,
      payerPrincipalId: payer,
      choice: accounts.length === 0 ? payer : null,
      settings: settingsPrefill(request.settings ?? null),
      shadow: request.shadow === true,
    },
    request as TriggerUpdateRequest,
  );
  return { ...filled, subject: kind ? subjectFor(kind, filled.subject) : filled.subject };
}

/** A trigger as a TRIGGER_CHANGE draft would leave it, in the trigger editor's form. */
export function mergedTrigger(
  body: Draft['body'],
  trigger: Trigger,
  settings: AgentSettings,
): TriggerDraft {
  return definitionOver(triggerDraftOf(trigger, settings), body as TriggerUpdateRequest);
}
