import { computed, effect, inject, Injectable, resource, signal } from '@angular/core';
import { Api } from '../../../api/generated/api';
import {
  getDeparture,
  getGroup,
  listGroups,
  listMemberAccounts,
  listMembers,
  listOpenDepartures,
} from '../../../api/generated/functions';
import type {
  DepartureSummary,
  Group,
  GroupSummary,
  Member,
  MemberAccount,
} from '../../../api/generated/models';
import { loadEach } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { eachResource } from '../../../core/each-resource';
import { pagedResource } from '../../../core/paged-resource';
import { can } from '../../../core/permissions';
import { openItems } from './departure-view';
import { onlyOwnerId } from './members-view';

const PAGE_SIZE = 100;
/** How many groups' members the page reads at a time. */
const READS_AT_A_TIME = 6;
/** How many of those who left the list says what waits of, one read each. */
const LEFT_READ = 50;

/**
 * What the pages of People read (ADR-0146), held once by each of its lists and shared with the page
 * that opens beside it: the members, the groups, each member's accounts on company systems (status
 * only, I4) and the members who left whose checklist is open. The API lists members without their
 * accounts, groups without their members and those who left without what waits, so each is read for
 * its row once a page asks for it.
 */
@Injectable()
export class MembersData {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);

  readonly canManage = computed(() => can.manageMembers(this.current.access()));
  readonly canManageGroups = computed(() => can.manageGroups(this.current.access()));

  // --- Members ------------------------------------------------------------------------------------

  readonly members = pagedResource<Member, string>({
    params: () => this.current.id(),
    load: (companyId, cursor) =>
      this.api.invoke(listMembers, { companyId, limit: PAGE_SIZE, cursor }),
  });
  /** The only owner, once every member is loaded: they stay until another owner exists. */
  readonly onlyOwner = computed(() => onlyOwnerId(this.members.items(), !this.members.hasMore()));

  /** The member whose page is open: read on until the list holds them. */
  private readonly sought = signal<string | null>(null);

  constructor() {
    effect(() => {
      const userId = this.sought();
      if (!userId || this.members.failed() || this.members.moreFailed()) return;
      if (!this.members.items().some((m) => m.userId === userId) && this.members.hasMore()) {
        this.members.loadMore();
      }
    });
  }

  seek(userId: string): void {
    this.sought.set(userId);
  }

  // --- Each member's accounts -----------------------------------------------------------------------

  private readonly accountsWanted = signal(false);
  /** Each member's accounts, once the list shows them. */
  readonly accounts = eachResource<readonly MemberAccount[]>({
    params: () => {
      const companyId = this.current.id();
      const sought = this.sought();
      if (!companyId || !this.canManage()) return undefined;
      const ids = this.accountsWanted() ? this.members.items().map((m) => m.userId) : [];
      return { companyId, ids: sought && !ids.includes(sought) ? [...ids, sought] : ids };
    },
    load: async (companyId, userId) =>
      (await this.api.invoke(listMemberAccounts, { companyId, userId })).items,
  });

  wantAccounts(): void {
    this.accountsWanted.set(true);
  }

  // --- Who left -------------------------------------------------------------------------------------

  readonly left = resource({
    params: () => (this.canManage() ? this.current.id() : undefined),
    loader: ({ params: companyId }) => this.api.invoke(listOpenDepartures, { companyId }),
  });
  /** The members who left and whose checklist is still open (the package 6 contract, §5.5). */
  readonly departures = computed<readonly DepartureSummary[]>(() =>
    this.left.hasValue() ? (this.left.value()?.items ?? []) : [],
  );
  /** For the tabs of the place: how many who left still need someone. */
  readonly needs = computed(() => ({ left: this.departures().length }));

  private readonly waitingWanted = signal(false);
  /** How many things of each who left need someone. */
  readonly waiting = eachResource<number>({
    params: () => {
      const companyId = this.current.id();
      if (!companyId || !this.waitingWanted()) return undefined;
      const ids = this.departures().map((d) => d.principalId);
      return { companyId, ids: ids.slice(0, LEFT_READ) };
    },
    load: async (companyId, principalId) =>
      openItems(await this.api.invoke(getDeparture, { companyId, principalId })),
  });

  wantWaiting(): void {
    this.waitingWanted.set(true);
  }

  // --- Groups --------------------------------------------------------------------------------------

  readonly groups = pagedResource<GroupSummary, string>({
    params: () => this.current.id(),
    load: (companyId, cursor) =>
      this.api.invoke(listGroups, { companyId, limit: PAGE_SIZE, cursor }),
  });
  private readonly groupsWanted = signal(false);
  private readonly groupIds = computed(() =>
    this.groups
      .items()
      .map((g) => g.id)
      .join(','),
  );

  /** Every loaded group with its members (`getGroup`), once a page asks for them. */
  readonly groupDetails = resource({
    params: () => {
      const companyId = this.current.id();
      if (!companyId || !this.groupsWanted() || !this.canManageGroups()) return undefined;
      if (this.groups.firstLoad() || this.groups.failed()) return undefined;
      return { companyId, ids: this.groupIds() };
    },
    loader: async ({ params }): Promise<readonly Group[]> => {
      const ids = params.ids ? params.ids.split(',') : [];
      return loadEach(ids, READS_AT_A_TIME, (groupId) =>
        this.api.invoke(getGroup, { companyId: params.companyId, groupId }),
      );
    },
  });

  /** Reads every group's members: at once the first time, again when asked once more. */
  wantGroupDetails(): void {
    if (!this.groupsWanted()) this.groupsWanted.set(true);
    else if (!this.groupDetails.isLoading()) this.groupDetails.reload();
  }

  /** The group as last read, with its members; null before. */
  groupOf(groupId: string): Group | null {
    const all = this.groupDetails.hasValue() ? this.groupDetails.value() : null;
    return all?.find((g) => g.id === groupId) ?? null;
  }

  /** The groups the member is in; null until every group's members are read. */
  groupsOf(userId: string): readonly Group[] | null {
    if (!this.groupDetails.hasValue()) return null;
    return (this.groupDetails.value() ?? []).filter((g) =>
      g.members.some((m) => m.userId === userId),
    );
  }

  /** A group as the server answered a change: its row and its members follow at once. */
  putGroup(group: Group): void {
    const summary: GroupSummary = {
      id: group.id,
      name: group.name,
      description: group.description ?? null,
      memberCount: group.members.length,
    };
    const known = this.groups.items().some((g) => g.id === group.id);
    this.groups.update((items) =>
      known ? items.map((g) => (g.id === group.id ? summary : g)) : [...items, summary],
    );
    if (this.groupDetails.hasValue()) {
      const all = this.groupDetails.value() ?? [];
      this.groupDetails.set(
        all.some((g) => g.id === group.id)
          ? all.map((g) => (g.id === group.id ? group : g))
          : [...all, group],
      );
    }
  }

  /** A group deleted: gone from the rows and from every member's groups. */
  dropGroup(groupId: string): void {
    this.groups.update((items) => items.filter((g) => g.id !== groupId));
    if (this.groupDetails.hasValue()) {
      this.groupDetails.set((this.groupDetails.value() ?? []).filter((g) => g.id !== groupId));
    }
  }
}
