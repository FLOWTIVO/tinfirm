import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideInfo, lucidePlus, lucideServer, lucideTriangleAlert } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { deleteRunnerHost, listRunnerHosts } from '../../../api/generated/functions';
import type { RunnerHost } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { focusFragmentWhenReady } from '../../../core/fragment-focus';
import { Notify } from '../../../core/notify';
import { pagedResource } from '../../../core/paged-resource';
import { can, isMember } from '../../../core/permissions';
import { pollWhileVisible } from '../../../core/polling';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { PageHeader } from '../../../shared/page-header';
import { HostCapacity } from '../../../shared/runner-hosts/host-capacity';
import { PoolScheduleDialog } from '../../../shared/runner-hosts/pool-schedule-dialog';
import { RegisterRunnerHostDialog } from '../../../shared/runner-hosts/register-runner-host-dialog';
import { RunnerHostCard } from '../../../shared/runner-hosts/runner-host-card';
import { takesTurns } from '../../../shared/runner-hosts/runner-host-view';

const REMOVE_ERRORS = {
  'status:403': 'Only owners and admins remove company runner hosts.',
  'status:404': 'This runner host was removed already.',
};

const CAPACITY_ERRORS = {
  'status:403': 'Only owners and admins change a company runner host.',
  'status:404': 'This runner host no longer exists. Reload the page.',
  VALIDATION_FAILED: 'Choose a number from 1 to 1000.',
};

/**
 * The company's runner hosts (plan §5), the admin's page: each company host as the shared card
 * (online, offline and since when, draining, its version and whether it may run turns paid by a
 * budget, its slots and the number of runs set in Tinfirm, pending until the host confirms it);
 * register one with the company's scope, its token shown once; set the schedule of the ready
 * sandboxes of a host with a VM per run (ADR-0099); remove one, refused while it runs
 * (`RUNNER_HOST_HAS_ACTIVE_RUNS`). A member's own hosts are on Accounts. It follows the hosts every
 * 10 seconds while visible.
 */
@Component({
  selector: 'app-runner-hosts',
  imports: [
    ConfirmDialog,
    NgIcon,
    RouterLink,
    HlmAlertImports,
    HlmButton,
    HlmEmptyImports,
    HlmSpinner,
    ErrorState,
    ListSkeleton,
    PageHeader,
    PoolScheduleDialog,
    RegisterRunnerHostDialog,
    RunnerHostCard,
  ],
  providers: [
    provideIcons({
      lucideInfo,
      lucidePlus,
      lucideServer,
      lucideTriangleAlert,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './runner-hosts.html',
})
export class RunnerHosts {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  protected readonly current = inject(CurrentCompany);

  protected readonly canManage = computed(() => can.manageRunnerHosts(this.current.access()));
  /** An admin who is also a member has hosts of their own, on Accounts. */
  protected readonly hasOwnHosts = computed(() => isMember(this.current.access()));

  /** The company's hosts and the reader's own; this page shows the company's. */
  protected readonly hosts = pagedResource<RunnerHost, string>({
    params: () => this.current.id(),
    load: (companyId, cursor) =>
      this.api.invoke(listRunnerHosts, { companyId, limit: 100, cursor }),
  });
  protected readonly companyHosts = computed(() =>
    this.hosts.items().filter((host) => host.scope === 'COMPANY'),
  );
  /** Hosts are registered, and none takes turns now. */
  protected readonly noneTakesTurns = computed(
    () => this.companyHosts().length > 0 && !this.companyHosts().some(takesTurns),
  );

  protected readonly registerOpen = signal(false);

  constructor() {
    // Online state, last seen, active runs and confirmed limits change on their own.
    pollWhileVisible(() => {
      if (!this.hosts.firstLoad() && !this.hosts.loadingMore()) this.hosts.refresh();
    }, 10_000);
    // A queued turn links here, to the host that holds it.
    focusFragmentWhenReady(() => !this.hosts.firstLoad() && this.hosts.items().length > 0);
  }

  protected onRegistered(host: RunnerHost): void {
    this.hosts.refresh();
    this.notify.success(`${host.name} registered`, 'It shows online once it connects.');
  }

  protected readonly capacity = new HostCapacity(this.hosts, CAPACITY_ERRORS);

  // --- Ready sandboxes (ADR-0099) -------------------------------------------------------------

  protected readonly poolHost = signal<RunnerHost | null>(null);
  protected readonly poolOpen = signal(false);

  protected editPool(host: RunnerHost): void {
    this.poolHost.set(host);
    this.poolOpen.set(true);
  }

  protected onPoolSaved(updated: RunnerHost): void {
    this.hosts.update((items) => items.map((h) => (h.id === updated.id ? updated : h)));
    this.notify.success(
      updated.pool?.settings
        ? `Schedule of ${updated.name} saved`
        : `No sandbox waits on ${updated.name}`,
      updated.online
        ? 'The host follows it within a minute.'
        : 'The host follows it when it connects.',
    );
  }

  // --- Remove ---------------------------------------------------------------------------------

  protected readonly removing = new Confirmation<RunnerHost>();

  protected async confirmRemove(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId) return;
    const host = await this.removing.run(
      (host) => this.api.invoke(deleteRunnerHost, { companyId, runnerHostId: host.id }),
      REMOVE_ERRORS,
    );
    if (!host) return;
    this.hosts.update((items) => items.filter((h) => h.id !== host.id));
    this.notify.success(`${host.name} removed`, 'Its token no longer works.');
  }
}
