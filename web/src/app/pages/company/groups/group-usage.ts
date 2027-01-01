import { inject, Injectable, signal } from '@angular/core';
import { Api } from '../../../api/generated/api';
import { getGroupUsage } from '../../../api/generated/functions';
import type { GroupUsage } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { eachResource } from '../../../core/each-resource';
import { plural } from '../../../shared/words';
import { MembersData } from '../members/members-data';

/**
 * What each group may use (`getGroupUsage`): the agents shared with it, the systems' credentials
 * lent to it by grants (ADR-0072), and the service accounts that name it among their users. Read
 * once per group, as the list shows them; a group's page opened by its address reads its own.
 */
@Injectable()
export class GroupUsages {
  private readonly api = inject(Api);
  private readonly companyId = inject(CurrentCompany).id;
  private readonly data = inject(MembersData);
  private readonly listed = signal(false);
  private readonly sought = signal<string | null>(null);

  readonly usage = eachResource<GroupUsage>({
    params: () => {
      const companyId = this.companyId();
      if (!companyId || !this.data.canManageGroups()) return undefined;
      const sought = this.sought();
      const ids = this.listed() ? this.data.groups.items().map((g) => g.id) : [];
      return { companyId, ids: sought && !ids.includes(sought) ? [...ids, sought] : ids };
    },
    load: (companyId, groupId) => this.api.invoke(getGroupUsage, { companyId, groupId }),
  });

  wantAll(): void {
    this.listed.set(true);
  }

  seek(groupId: string): void {
    this.sought.set(groupId);
  }
}

/** How many agents, credentials and service accounts a group may use. */
export function usageCount(usage: GroupUsage): number {
  return usage.agents.length + usage.grants.length + usage.serviceIdentities.length;
}

/** "3 agents, 2 credentials", or "Shares nothing yet". */
export function usageSummary(usage: GroupUsage): string {
  const parts = [
    usage.agents.length && plural(usage.agents.length, 'agent'),
    usage.grants.length && plural(usage.grants.length, 'credential'),
    usage.serviceIdentities.length && plural(usage.serviceIdentities.length, 'service account'),
  ].filter(Boolean);
  return parts.join(', ') || 'Shares nothing yet';
}
