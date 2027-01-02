import { computed, inject, Injectable } from '@angular/core';
import { Api } from '../../../api/generated/api';
import { listRunnerHosts } from '../../../api/generated/functions';
import type { RunnerHost } from '../../../api/generated/models';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { pagedResource } from '../../../core/paged-resource';
import { pollWhileVisible } from '../../../core/polling';
import { HostCapacity } from '../../../shared/runner-hosts/host-capacity';

const CAPACITY_ERRORS = {
  'status:403': 'Only owners and admins change a company runner host.',
  'status:404': 'This runner host no longer exists. Reload the page.',
  VALIDATION_FAILED: 'Choose a number from 1 to 1000.',
};

/**
 * The company's runner hosts (plan §5), read once for the list and the page beside it, and again
 * every 10 seconds while the page is visible: whether one is online, its runs and a confirmed limit
 * change on their own. The list of hosts provides it. The server answers the reader's own hosts
 * too, which are under You, Accounts.
 */
@Injectable()
export class CompanyHosts {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);

  readonly all = pagedResource<RunnerHost, string>({
    params: () => this.current.id(),
    load: async (companyId) => ({
      items: await loadAll((cursor) =>
        this.api.invoke(listRunnerHosts, { companyId, limit: 100, cursor }),
      ),
    }),
  });
  readonly hosts = computed(() => this.all.items().filter((host) => host.scope === 'COMPANY'));
  readonly capacity = new HostCapacity(this.all, CAPACITY_ERRORS);

  constructor() {
    pollWhileVisible(() => {
      if (!this.all.firstLoad()) this.all.refresh();
    }, 10_000);
  }

  /** Shows a host as the server answered it. */
  replace(host: RunnerHost): void {
    this.all.update((items) => items.map((h) => (h.id === host.id ? host : h)));
  }

  remove(hostId: string): void {
    this.all.update((items) => items.filter((h) => h.id !== hostId));
  }
}
