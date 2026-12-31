import type { Api } from '../../../api/generated/api';
import {
  getAgent,
  listGroups,
  listSkills,
  listSystemRepositories,
  listSystems,
  listSystemTools,
  listTriggers,
} from '../../../api/generated/functions';
import type {
  Draft,
  ExternalSystem,
  SkillSummary,
  SystemRepository,
  SystemTool,
} from '../../../api/generated/models';
import { loadAll } from '../../../core/company-data';
import { CODE_HOST_KINDS } from '../agents/agent-draft';
import type { DraftNames } from './draft-text';
import { isDrafted } from './drafts';

/** What the review, and an editor filled from a draft, read beside it. */
export interface DraftFacts {
  readonly systems: readonly ExternalSystem[];
  /** By system: its tools, null when they could not be read; absent while they are read. */
  readonly tools: ReadonlyMap<string, readonly SystemTool[] | null>;
  readonly repositories: ReadonlyMap<string, SystemRepository>;
  /** The library's skills the person sees, by id. */
  readonly skills: ReadonlyMap<string, SkillSummary>;
  readonly names: DraftNames;
}

export const NO_FACTS: DraftFacts = {
  systems: [],
  tools: new Map(),
  repositories: new Map(),
  skills: new Map(),
  names: new Map(),
};

/** Which reads a draft's body needs, so that nothing is read again while they stay the same. */
export interface FactsWanted {
  readonly companyId: string;
  /** The systems whose tools it chooses from. */
  readonly systems: readonly string[];
  readonly repositories: boolean;
  readonly skills: boolean;
  readonly groups: boolean;
  /** The other triggers that a trigger is to hear. */
  readonly triggers: boolean;
  /** The agent of a new trigger, once there is one. */
  readonly agentId: string | null;
}

/** The kinds whose body gives an agent systems. */
const WITH_SYSTEMS: ReadonlySet<Draft['kind']> = new Set<Draft['kind']>([
  'AGENT',
  'AGENT_SYSTEMS',
  'AGENT_DEFINITION',
]);

/** What the review, and the editor filled from a draft, read of what its body names by id. */
export function factsWanted(
  companyId: string,
  draft: Pick<Draft, 'kind' | 'body'>,
): FactsWanted | null {
  const { kind, body } = draft;
  if (kind === 'CONNECT_ACCOUNT' || kind === 'PERSONAL_SERVER') return null;
  const listed = (key: string) => Array.isArray(body[key]) && body[key].length > 0;
  return {
    companyId,
    systems:
      WITH_SYSTEMS.has(kind) && Array.isArray(body['systems'])
        ? body['systems'].map((s: { systemId?: unknown }) => String(s?.systemId))
        : [],
    repositories: listed('repositories'),
    skills: listed('skills'),
    groups: listed('shareGroupIds') || typeof body['teamGroupId'] === 'string',
    triggers: typeof body['hears'] === 'object' && body['hears'] !== null,
    agentId:
      kind === 'TRIGGER' && typeof body['agentId'] === 'string' && !isDrafted(body['agentId'])
        ? body['agentId']
        : null,
  };
}

/**
 * The systems, tools, repositories, skills and groups a draft names, as the person may see them. What
 * cannot be read is left out, and shows by its id: it never keeps the draft from showing.
 */
export async function readFacts(api: Api, wanted: FactsWanted): Promise<DraftFacts> {
  const { companyId } = wanted;
  const [systems, groups, agent, library, triggers] = await Promise.all([
    loadAll((cursor) => api.invoke(listSystems, { companyId, limit: 100, cursor })).catch(() => []),
    wanted.groups
      ? loadAll((cursor) => api.invoke(listGroups, { companyId, limit: 100, cursor })).catch(
          () => [],
        )
      : [],
    wanted.agentId
      ? api.invoke(getAgent, { companyId, agentId: wanted.agentId }).catch(() => null)
      : null,
    wanted.skills
      ? loadAll((cursor) => api.invoke(listSkills, { companyId, limit: 100, cursor })).catch(
          () => [],
        )
      : [],
    wanted.triggers
      ? loadAll((cursor) => api.invoke(listTriggers, { companyId, limit: 100, cursor })).catch(
          () => [],
        )
      : [],
  ]);
  const names = new Map<string, string>([
    ...systems.map((s) => [s.id, s.name] as const),
    ...groups.map((g) => [g.id, g.name] as const),
    ...triggers.map((t) => [t.id, t.name] as const),
    ...(agent ? [[agent.id, agent.name] as const] : []),
  ]);
  const tools = new Map<string, readonly SystemTool[] | null>(
    await Promise.all(
      wanted.systems
        .filter((id) => systems.some((s) => s.id === id))
        .map(async (systemId) => {
          const list = await api
            .invoke(listSystemTools, { companyId, systemId })
            .then((answer) => answer.items)
            .catch(() => null);
          return [systemId, list] as const;
        }),
    ),
  );
  const repositories = new Map<string, SystemRepository>();
  if (wanted.repositories) {
    const found = await Promise.all(
      systems
        .filter((s) => CODE_HOST_KINDS.has(s.kind))
        .map((system) =>
          loadAll((cursor) =>
            api.invoke(listSystemRepositories, {
              companyId,
              systemId: system.id,
              limit: 100,
              cursor,
            }),
          ).catch(() => []),
        ),
    );
    for (const repository of found.flat()) {
      repositories.set(repository.id, repository);
      names.set(repository.id, repository.name);
    }
  }
  const skills = new Map(library.map((k) => [k.id, k] as const));
  return { systems, tools, repositories, skills, names };
}
