import { computed, inject, linkedSignal, resource, type Signal, signal } from '@angular/core';
import { Api } from '../../../api/generated/api';
import { listGroups, listMembers, replaceSkillShares } from '../../../api/generated/functions';
import type { Skill } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { loadAll } from '../../../core/company-data';
import { Notify } from '../../../core/notify';
import { sharePeople } from '../../../shared/share-people';
import type { ShareChange } from '../../../shared/share-with';

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');

const withChange = (ids: readonly string[], { id, on }: ShareChange) => [
  ...ids.filter((known) => known !== id),
  ...(on ? [id] : []),
];

/**
 * Whom a skill is shared with (the skills contract §4.3): its groups and people by name, and what
 * whoever edits it ticked and has not saved (`replaceSkillShares`). Its page makes one, in an
 * injection context; the company's members are read once an editor opens the sharing. Taking a share
 * from someone takes the skill from no agent that pins it.
 */
export class SkillSharing {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  constructor(
    private readonly companyId: Signal<string | undefined>,
    private readonly skill: Signal<Skill | undefined>,
    /** An editor looks at it. */
    private readonly open: Signal<boolean>,
  ) {}

  readonly groupsRes = resource({
    params: () => this.companyId(),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listGroups, { companyId, limit: 100, cursor })),
  });
  readonly groups = computed(() =>
    this.groupsRes.hasValue() ? (this.groupsRes.value() ?? []) : [],
  );

  /** Opened once: the members stay while the page does. */
  private readonly opened = linkedSignal<boolean, boolean>({
    source: () => this.open(),
    computation: (now, before) => now || !!before?.value,
  });
  readonly membersRes = resource({
    params: () => (this.opened() ? this.companyId() : undefined),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listMembers, { companyId, limit: 100, cursor })),
  });
  readonly people = computed(() => {
    const skill = this.skill();
    return sharePeople(
      this.membersRes.hasValue() ? (this.membersRes.value() ?? []) : [],
      skill?.memberShares ?? [],
      { principalId: skill?.ownerPrincipalId },
    );
  });

  // --- As it is -------------------------------------------------------------------------------

  /** The groups it is shared with: by name as far as they are known. */
  readonly sharedGroups = computed(() => {
    const groups = new Map(this.groups().map((g) => [g.id, g]));
    return (this.skill()?.shareGroupIds ?? []).map((id) => {
      const group = groups.get(id);
      return { id, name: group?.name ?? 'A group', memberCount: group?.memberCount };
    });
  });
  readonly sharedPeople = computed(() => this.skill()?.memberShares ?? []);

  // --- As it will be --------------------------------------------------------------------------

  readonly groupIds = linkedSignal(() => [...(this.skill()?.shareGroupIds ?? [])]);
  readonly principalIds = linkedSignal(() =>
    (this.skill()?.memberShares ?? []).map((m) => m.principalId),
  );
  readonly changed = computed(() => {
    const skill = this.skill();
    return (
      !!skill &&
      (!sameSet(this.groupIds(), skill.shareGroupIds) ||
        !sameSet(
          this.principalIds(),
          skill.memberShares.map((m) => m.principalId),
        ))
    );
  });
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  pickGroup(change: ShareChange): void {
    this.groupIds.update((ids) => withChange(ids, change));
    this.error.set(null);
  }

  pickPerson(change: ShareChange): void {
    this.principalIds.update((ids) => withChange(ids, change));
    this.error.set(null);
  }

  discard(): void {
    const skill = this.skill();
    this.groupIds.set([...(skill?.shareGroupIds ?? [])]);
    this.principalIds.set((skill?.memberShares ?? []).map((m) => m.principalId));
    this.error.set(null);
  }

  /** Saves what was ticked, and gives the skill as the server answers it; null when it refused. */
  async save(): Promise<Skill | null> {
    const companyId = this.companyId();
    const skill = this.skill();
    if (!companyId || !skill || this.saving()) return null;
    this.saving.set(true);
    this.error.set(null);
    try {
      const saved = await this.api.invoke(replaceSkillShares, {
        companyId,
        skillId: skill.id,
        body: { groupIds: this.groupIds(), principalIds: this.principalIds() },
      });
      this.notify.success(
        'Sharing saved',
        'Taking a share from someone takes the skill from no agent that has it.',
      );
      return saved;
    } catch (error) {
      this.error.set(problemMessage(error));
      return null;
    } finally {
      this.saving.set(false);
    }
  }
}
