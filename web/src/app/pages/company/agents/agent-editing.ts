import { computed, inject, Injectable, resource, signal } from '@angular/core';
import { Api } from '../../../api/generated/api';
import {
  getMyModelAccess,
  listGatewayModels,
  listGroups,
  listMembers,
  listSkills,
  listSystemRepositories,
  listSystems,
  listSystemTools,
} from '../../../api/generated/functions';
import type {
  Agent,
  AgentRepositoryAccess,
  AgentRuntime,
  ExternalSystem,
  SkillSummary,
  SystemRepository,
  SystemTool,
} from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { Session } from '../../../core/session';
import { sharePeople } from '../../../shared/share-people';
import { AGENT_SKILLS_MAX } from '../skills/skill-labels';
import { type AgentChangeItem, changesOf, type ToolChoice, versionAfter } from './agent-changes';
import {
  AGENT_SYSTEM_KINDS,
  type AgentDraft,
  changeOf,
  changedSections,
  CODE_HOST_KINDS,
  type DraftSkill,
  type DraftSystem,
  type DraftTool,
  draftOf,
  effectOfPick,
  EMPTY_DRAFT,
  hostProblem,
  normalizeHost,
  takesTwoApprovers,
  toolsForNewSystem,
  turnTimeLimitProblem,
  twoApproversHint,
} from './agent-draft';
import type { EditorErrorAt, EditorErrors, EditorField } from './agent-editor-errors';
import { suggestedRuntime, type SuggestedRuntime } from './default-runtime';

/** What a system serves, read once for the visit. */
export interface Loaded<T> {
  readonly state: 'loading' | 'ok' | 'error';
  readonly items: readonly T[];
}

const LOADING: Loaded<never> = { state: 'loading', items: [] };

/** As many as the server takes. */
const HOSTS_MAX = 100;

/**
 * The agent as its editor has it (plan §4.3): the draft, what it changes of the saved agent, what
 * is wrong with it, and what of the company it may name. The editor provides one and its sections
 * share it, so that nothing typed is lost when one closes. It saves nothing: that is the page's.
 */
@Injectable()
export class AgentEditing {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly companyId = inject(CurrentCompany).id;

  /** The agent is a new one, known once the address is read. */
  readonly isNew = signal(false);
  /** The agent as saved: the baseline of a change, replaced by each part's answer. */
  readonly saved = signal<Agent | null>(null);
  readonly draft = signal<AgentDraft>(EMPTY_DRAFT);

  readonly errors = signal<EditorErrors>({});
  /** What a refused save named, shown where it stands. */
  readonly errorAt = signal<EditorErrorAt | null>(null);

  /** What the saved agent was, as a draft: to say what a part was before the change. */
  readonly before = computed(() => {
    const saved = this.saved();
    return saved ? draftOf(saved) : null;
  });
  /** The draft differs from the saved agent: there is something to send. */
  readonly changed = computed(() => {
    const saved = this.saved();
    return !!saved && changedSections(changeOf(saved, this.draft())).length > 0;
  });
  readonly changes = computed<readonly AgentChangeItem[]>(() => {
    const saved = this.saved();
    if (!saved) return [];
    const names = new Map([
      ...this.groups().map((g) => [g.id, g.name] as const),
      ...this.people().map((p) => [p.principalId, p.name] as const),
    ]);
    return changesOf(saved, this.draft(), names);
  });
  /** It may do more than before: whoever uses it accepts the change first. */
  readonly widens = computed(() => this.changes().some((change) => change.more));
  readonly nextVersion = computed(() => {
    const saved = this.saved();
    return saved ? versionAfter(saved, this.draft()) : 1;
  });

  patch(change: Partial<AgentDraft>, field?: EditorField): void {
    this.draft.update((d) => ({ ...d, ...change }));
    if (field) this.clearError(field);
  }

  clearError(field: EditorField): void {
    if (this.errors()[field]) this.errors.update(({ [field]: _, ...rest }) => rest);
    if (this.errorAt()?.field === field) this.errorAt.set(null);
  }

  /** The form's own checks before it is sent; the server checks everything again. */
  validate(): EditorErrors {
    const d = this.draft();
    const errors: EditorErrors = {};
    const name = d.name.trim();
    if (!name) errors.name = 'Enter a name.';
    else if (name.length > 100) errors.name = 'At most 100 characters.';
    const handle = d.handle.trim().toLowerCase();
    if (handle && !/^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$/.test(handle)) {
      errors.handle =
        'Use 1 to 50 lower-case letters, digits and hyphens, not starting or ending with a hyphen.';
    }
    if (d.description.trim().length > 1000) errors.description = 'At most 1000 characters.';
    if (d.runtimes.length === 0) errors.runtimes = 'Pick at least one runtime.';
    const limit = turnTimeLimitProblem(d.turnTimeLimitMinutes);
    if (limit) errors.turnTimeLimitMinutes = limit;
    return errors;
  }

  /** The handle it gets: the one typed, else the one its name makes. */
  readonly handle = computed(() => {
    const d = this.draft();
    return (
      d.handle.trim() ||
      d.name
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 50)
    );
  });

  // --- Systems and their tools -------------------------------------------------------------------

  readonly systemsRes = resource({
    params: () => this.companyId(),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listSystems, { companyId, limit: 100, cursor })),
  });
  /** The company's systems an agent may use. */
  readonly systems = computed<readonly ExternalSystem[]>(() =>
    (this.systemsRes.hasValue() ? (this.systemsRes.value() ?? []) : [])
      .filter((s) => !s.personal && AGENT_SYSTEM_KINDS.has(s.kind))
      .sort((a, b) => a.name.localeCompare(b.name)),
  );
  /** Those it does not use yet. */
  readonly addable = computed(() => {
    const on = new Set(this.draft().systems.map((s) => s.systemId));
    return this.systems().filter((s) => !on.has(s.id));
  });
  /** The system being added, while its tools are read. */
  readonly adding = signal<string | null>(null);

  private readonly tools = signal<Readonly<Record<string, Loaded<SystemTool>>>>({});
  private readonly toolsAsked = new Map<string, Promise<readonly SystemTool[]>>();
  private readonly repositories = signal<Readonly<Record<string, Loaded<SystemRepository>>>>({});

  /** Reads what the systems of the draft serve, each once. */
  readServed(): void {
    const companyId = this.companyId();
    if (!companyId) return;
    for (const s of this.draft().systems) {
      this.ensureTools(companyId, s.systemId).catch(() => undefined);
      if (CODE_HOST_KINDS.has(s.kind)) this.ensureRepositories(companyId, s.systemId);
    }
  }

  /** Who asks while they are read gets the same answer: a system added then would have no tool. */
  private ensureTools(companyId: string, systemId: string): Promise<readonly SystemTool[]> {
    const asked = this.toolsAsked.get(systemId);
    if (asked && this.tools()[systemId]?.state !== 'error') return asked;
    this.tools.update((t) => ({ ...t, [systemId]: LOADING }));
    const read = this.api.invoke(listSystemTools, { companyId, systemId }).then(
      (list) => {
        this.tools.update((t) => ({ ...t, [systemId]: { state: 'ok', items: list.items } }));
        return list.items;
      },
      (error: unknown) => {
        this.tools.update((t) => ({ ...t, [systemId]: { state: 'error', items: [] } }));
        throw error;
      },
    );
    this.toolsAsked.set(systemId, read);
    return read;
  }

  private ensureRepositories(companyId: string, systemId: string): void {
    const known = this.repositories()[systemId];
    if (known && known.state !== 'error') return;
    this.repositories.update((r) => ({ ...r, [systemId]: LOADING }));
    loadAll((cursor) =>
      this.api.invoke(listSystemRepositories, { companyId, systemId, limit: 100, cursor }),
    ).then(
      (items) => this.repositories.update((r) => ({ ...r, [systemId]: { state: 'ok', items } })),
      () => this.repositories.update((r) => ({ ...r, [systemId]: { state: 'error', items: [] } })),
    );
  }

  /** Adds a system with the tools it serves; says whether it did. */
  async addSystem(systemId: string): Promise<boolean> {
    const companyId = this.companyId();
    const system = this.systems().find((s) => s.id === systemId);
    if (!companyId || !system || this.adding()) return false;
    this.adding.set(system.id);
    this.clearError('systems');
    try {
      const served = await this.ensureTools(companyId, system.id);
      this.draft.update((d) => ({
        ...d,
        systems: [
          ...d.systems,
          {
            systemId: system.id,
            name: system.name,
            handle: system.handle,
            kind: system.kind,
            tools: toolsForNewSystem(served),
          },
        ],
      }));
      return true;
    } catch (error) {
      this.errors.update((e) => ({
        ...e,
        systems: `Couldn't read the tools of ${system.name}. ${problemMessage(error)}`,
      }));
      return false;
    } finally {
      this.adding.set(null);
    }
  }

  /** A system takes its repositories with it, as on the server. */
  removeSystem(systemId: string): void {
    this.draft.update((d) => ({
      ...d,
      systems: d.systems.filter((s) => s.systemId !== systemId),
      repositories: d.repositories.filter((r) => r.systemId !== systemId),
    }));
    this.clearError('systems');
  }

  /** The tools the system serves that the agent does not have. */
  moreTools(system: DraftSystem): DraftTool[] {
    const served = this.tools()[system.systemId]?.items ?? [];
    const listed = new Set(system.tools.map((t) => t.name));
    return toolsForNewSystem(served).filter((t) => !listed.has(t.name));
  }

  addTool(systemId: string, tool: DraftTool): void {
    this.updateSystem(systemId, (s) => ({ ...s, tools: [...s.tools, tool] }));
  }

  removeTool(systemId: string, tool: string): void {
    this.updateSystem(systemId, (s) => ({ ...s, tools: s.tools.filter((t) => t.name !== tool) }));
  }

  /**
   * What the tool may do from now on: chosen for the effect the page shows, so that the server takes
   * it anew for that (I19). Two approvers are a setting of "Asks first" (ADR-0124).
   */
  chooseTool(systemId: string, tool: string, choice: ToolChoice): void {
    this.updateSystem(systemId, (s) => ({
      ...s,
      tools: s.tools.map((t) =>
        t.name === tool
          ? {
              ...t,
              mode: choice === 'ALLOW' ? 'ALLOW' : 'ASK',
              picked: effectOfPick(t.effect),
              twoApprovers: choice === 'TWO',
            }
          : t,
      ),
    }));
  }

  private updateSystem(systemId: string, change: (s: DraftSystem) => DraftSystem): void {
    this.draft.update((d) => ({
      ...d,
      systems: d.systems.map((s) => (s.systemId === systemId ? change(s) : s)),
    }));
    this.clearError('systems');
  }

  /**
   * Who approves a call that needs two approvers, once a tool needs them, with a warning where the
   * company has too few Owners and Admins (ADR-0124).
   */
  readonly twoApprovers = computed(() => {
    const on = this.draft().systems.some((s) =>
      s.tools.some((t) => t.twoApprovers && takesTwoApprovers(t)),
    );
    if (!on) return null;
    const members = this.membersRes.hasValue() ? (this.membersRes.value() ?? null) : null;
    return twoApproversHint(
      members
        ? members.filter((m) => (m.role === 'OWNER' || m.role === 'ADMIN') && !m.suspended).length
        : null,
    );
  });

  // --- Repositories and hosts --------------------------------------------------------------------

  /** A code host's repositories; one the agent has that is not listed any more stays. */
  repositoriesOf(systemId: string): Loaded<SystemRepository> {
    const loaded = this.repositories()[systemId] ?? LOADING;
    const known = new Set(loaded.items.map((r) => r.id));
    const extra = this.draft()
      .repositories.filter((r) => r.systemId === systemId && !known.has(r.repositoryId))
      .map((r) => ({ id: r.repositoryId, systemId, name: r.name, url: '' }));
    return { state: loaded.state, items: [...loaded.items, ...extra] };
  }

  accessTo(repositoryId: string): AgentRepositoryAccess | undefined {
    return this.draft().repositories.find((r) => r.repositoryId === repositoryId)?.access;
  }

  toggleRepository(repository: SystemRepository, on: boolean): void {
    const others = this.draft().repositories.filter((r) => r.repositoryId !== repository.id);
    const added = {
      repositoryId: repository.id,
      systemId: repository.systemId,
      name: repository.name,
      access: 'READ' as const,
    };
    this.patch({ repositories: on ? [...others, added] : others }, 'repositories');
  }

  setAccess(repositoryId: string, access: string): void {
    if (access !== 'READ' && access !== 'WRITE') return;
    this.patch(
      {
        repositories: this.draft().repositories.map((r) =>
          r.repositoryId === repositoryId ? { ...r, access } : r,
        ),
      },
      'repositories',
    );
  }

  /** Adds a network host, or says why not. */
  addHost(raw: string, reason: string): string | null {
    const problem = hostProblem(raw);
    if (problem) return problem;
    const host = normalizeHost(raw);
    const hosts = this.draft().hosts;
    if (hosts.some((h) => normalizeHost(h.host) === host)) return `${host} is listed already.`;
    if (hosts.length >= HOSTS_MAX) return `An agent may reach at most ${HOSTS_MAX} network hosts.`;
    this.patch({ hosts: [...hosts, { host, reason: reason.trim() || null }] }, 'hosts');
    return null;
  }

  removeHost(host: string): void {
    this.patch({ hosts: this.draft().hosts.filter((h) => h.host !== host) }, 'hosts');
  }

  // --- Skills ------------------------------------------------------------------------------------

  /** The library is read once the skills are opened. */
  readonly libraryWanted = signal(false);
  readonly libraryRes = resource({
    params: () => (this.libraryWanted() ? this.companyId() : undefined),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listSkills, { companyId, limit: 100, cursor })),
  });
  /** The skills the reader sees (ADR-0064). */
  readonly library = computed<readonly SkillSummary[]>(() =>
    this.libraryRes.hasValue() ? (this.libraryRes.value() ?? []) : [],
  );

  /** Adds a skill of the library at its latest version. */
  addSkill(skill: SkillSummary): void {
    const skills = this.draft().skills;
    if (skills.length >= AGENT_SKILLS_MAX || skills.some((k) => k.skillId === skill.id)) return;
    const added: DraftSkill = {
      skillId: skill.id,
      name: skill.name,
      description: skill.description,
      version: skill.latestVersion,
      latestVersion: skill.latestVersion,
      deleted: false,
    };
    this.patch(
      { skills: [...skills, added].sort((a, b) => a.name.localeCompare(b.name)) },
      'skills',
    );
  }

  removeSkill(skillId: string): void {
    this.patch({ skills: this.draft().skills.filter((k) => k.skillId !== skillId) }, 'skills');
  }

  /** Moves a pin, up or down; a deleted skill's never moves. */
  pinSkill(skillId: string, version: number): void {
    const moves = (k: DraftSkill) =>
      k.skillId === skillId &&
      !k.deleted &&
      Number.isInteger(version) &&
      version >= 1 &&
      version <= k.latestVersion;
    this.patch(
      { skills: this.draft().skills.map((k) => (moves(k) ? { ...k, version } : k)) },
      'skills',
    );
  }

  // --- Sharing -----------------------------------------------------------------------------------

  readonly groupsRes = resource({
    params: () => this.companyId(),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listGroups, { companyId, limit: 100, cursor })),
  });
  readonly groups = computed(() =>
    this.groupsRes.hasValue() ? (this.groupsRes.value() ?? []) : [],
  );
  readonly membersRes = resource({
    params: () => this.companyId(),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listMembers, { companyId, limit: 100, cursor })),
  });
  /** The people it may be shared with on their own: not its owner, who is the reader for a new one. */
  readonly people = computed(() => {
    const saved = this.saved();
    return sharePeople(
      this.membersRes.hasValue() ? (this.membersRes.value() ?? []) : [],
      saved?.memberShares ?? [],
      saved ? { principalId: saved.ownerPrincipalId } : { userId: this.session.user()?.id },
    );
  });
  /** Whom it is shared with, by name: the groups, then the people. */
  readonly sharedNames = computed(() => {
    const d = this.draft();
    return [
      ...this.groups()
        .filter((g) => d.shareGroupIds.includes(g.id))
        .map((g) => g.name),
      ...this.people()
        .filter((p) => d.sharePrincipalIds.includes(p.principalId))
        .map((p) => p.name),
    ];
  });

  shareWithGroup(groupId: string, on: boolean): void {
    const ids = this.draft().shareGroupIds.filter((id) => id !== groupId);
    this.patch({ shareGroupIds: on ? [...ids, groupId] : ids }, 'shares');
  }

  shareWithPerson(principalId: string, on: boolean): void {
    const ids = this.draft().sharePrincipalIds.filter((id) => id !== principalId);
    this.patch({ sharePrincipalIds: on ? [...ids, principalId] : ids }, 'shares');
  }

  // --- Runtimes ----------------------------------------------------------------------------------

  /** For a new agent: the gateway's models (409 without a gateway) and the reader's subscriptions. */
  private readonly gatewayModelsRes = resource({
    params: () => (this.isNew() ? this.companyId() : undefined),
    loader: ({ params: companyId }) => this.api.invoke(listGatewayModels, { companyId }),
  });
  private readonly myAccessRes = resource({
    params: () => (this.isNew() ? this.companyId() : undefined),
    loader: ({ params: companyId }) => this.api.invoke(getMyModelAccess, { companyId }),
  });
  /** The person, or what the form starts from, chose the runtimes: nothing is suggested any more. */
  readonly runtimesPicked = signal(false);
  /** The runtime a new agent starts on, once both reads answered or failed (default-runtime.ts). */
  readonly suggestion = computed<SuggestedRuntime | null>(() => {
    const models = this.gatewayModelsRes;
    const access = this.myAccessRes;
    if (!this.isNew() || !this.companyId() || models.isLoading() || access.isLoading()) return null;
    return suggestedRuntime(
      models.hasValue() ? (models.value()?.models ?? []) : null,
      access.hasValue() ? (access.value()?.subscriptions ?? []) : [],
    );
  });
  /** The suggestion, while the draft still starts on it. */
  readonly shownSuggestion = computed(() => {
    const s = this.suggestion();
    return s && !this.runtimesPicked() && this.draft().runtimes[0] === s.runtime ? s : null;
  });

  toggleRuntime(runtime: AgentRuntime, on: boolean): void {
    this.runtimesPicked.set(true);
    const runtimes = this.draft().runtimes.filter((r) => r !== runtime);
    this.patch({ runtimes: on ? [...runtimes, runtime] : runtimes }, 'runtimes');
  }

  makeDefault(runtime: AgentRuntime): void {
    this.runtimesPicked.set(true);
    this.patch({ runtimes: [runtime, ...this.draft().runtimes.filter((r) => r !== runtime)] });
  }
}
