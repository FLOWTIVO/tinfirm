import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideServer, lucideTrash2 } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { Api } from '../../../api/generated/api';
import { deleteRunnerHost } from '../../../api/generated/functions';
import type { RunnerHost } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { mediaQuery, THREE_COLUMNS } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { can } from '../../../core/permissions';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ROWS } from '../../../shared/place/rows';
import { THING } from '../../../shared/place/thing-page';
import { PoolScheduleDialog } from '../../../shared/runner-hosts/pool-schedule-dialog';
import { RunnerHostDetails } from '../../../shared/runner-hosts/runner-host-details';
import { hostKind, hostState } from '../../../shared/runner-hosts/runner-host-view';
import { plural } from '../../../shared/words';
import { NotFound } from '../../not-found';
import { CompanyHosts } from './company-hosts';

const REMOVE_ERRORS = {
  'status:403': 'Only owners and admins remove company runner hosts.',
  'status:404': 'This runner host was removed already.',
};

/**
 * One runner host of the company (plan §5, ADR-0146): its details (`app-runner-host-details`), its
 * runs at a time, the schedule of its ready sandboxes (ADR-0099), and removing it, which the server
 * refuses while it runs (`RUNNER_HOST_HAS_ACTIVE_RUNS`). It shows what the list read
 * (`CompanyHosts`), as no request answers one host.
 */
@Component({
  selector: 'app-runner-host-page',
  imports: [
    ConfirmDialog,
    ErrorState,
    HlmButton,
    ListSkeleton,
    NgIcon,
    NotFound,
    PoolScheduleDialog,
    RunnerHostDetails,
    ...ROWS,
    ...THING,
  ],
  providers: [provideIcons({ lucideServer, lucideTrash2 })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id() ?? '';
    @let h = host();
    @if (gone()) {
      <app-not-found />
    } @else {
      <app-thing-page
        backLabel="runner hosts"
        [back]="['/c', companyId, 'runner-hosts']"
        [beside]="beside()"
        [heading]="h?.name ?? 'Runner host'"
      >
        @if (h) {
          <app-tile thingLead icon="lucideServer" [off]="!h.online" />
        }
        @if (h && state(); as st) {
          <ng-container thingState>
            <app-state data-testid="host-state" [tone]="st.tone">{{ st.word }}</app-state>
            <span class="truncate" data-testid="host-kind">
              @if (st.standing === 'OFFLINE') {
                {{ st.text }}
              }
              @if (kind()) {
                · {{ kind() }}
              }
            </span>
          </ng-container>
        }
        @if (h && canManage()) {
          <button
            thingActions
            hlmBtn
            variant="ghost"
            size="icon"
            type="button"
            class="text-muted-foreground text-xl"
            data-testid="host-remove"
            [attr.aria-label]="'Remove ' + h.name"
            [title]="'Remove ' + h.name"
            (click)="removing.ask(h)"
          >
            <ng-icon name="lucideTrash2" aria-hidden="true" />
          </button>
        }

        @if (h) {
          <app-runner-host-details
            [host]="h"
            [editable]="canManage()"
            [desired]="company.capacity.desired(h)"
            [capacityError]="company.capacity.error(h)"
            (capacityChange)="company.capacity.set(h, $event)"
            (poolEdit)="poolOpen.set(true)"
          />
        } @else if (company.all.failed()) {
          <app-error-state
            class="block p-4"
            heading="Couldn't load this runner host"
            [error]="company.all.error()"
            (retry)="company.all.retry()"
          />
        } @else {
          <app-list-skeleton class="block p-4" label="Loading the runner host" [rows]="4" />
        }
      </app-thing-page>

      @if (h) {
        <app-pool-schedule-dialog
          [(open)]="poolOpen"
          [companyId]="companyId"
          [host]="h"
          (saved)="onPoolSaved($event)"
        />
        <app-confirm-dialog
          confirmLabel="Remove"
          confirmTestId="confirm-remove-host"
          errorTestId="remove-host-error"
          testId="remove-host-dialog"
          [blocked]="h.activeRuns > 0"
          [busy]="removing.busy()"
          [error]="removing.error()"
          [heading]="'Remove ' + h.name + '?'"
          [open]="removing.open()"
          (confirm)="confirmRemove()"
          (closed)="removing.close()"
        >
          @if (h.activeRuns > 0) {
            {{ plural(h.activeRuns, 'run is', 'runs are') }} at work on it. Cancel them or wait for
            them to finish, then remove it.
          } @else {
            It gets no more runs, and its token stops working. To use the machine again you add it
            with a new token.
          }
        </app-confirm-dialog>
      }
    }
  `,
})
export class RunnerHostPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);
  protected readonly current = inject(CurrentCompany);
  protected readonly company = inject(CompanyHosts);

  /** The route's `:hostId`. */
  readonly hostId = input.required<string>();

  protected readonly beside = mediaQuery(THREE_COLUMNS);
  protected readonly plural = plural;
  protected readonly canManage = computed(() => can.manageRunnerHosts(this.current.access()));

  protected readonly host = computed(() =>
    this.company.hosts().find((host) => host.id === this.hostId()),
  );
  /** The list is read, and this host is not in it. */
  protected readonly gone = computed(
    () => !this.host() && !this.company.all.firstLoad() && !this.company.all.failed(),
  );
  protected readonly state = computed(() => {
    const host = this.host();
    return host ? hostState(host) : null;
  });
  protected readonly kind = computed(() => {
    const host = this.host();
    return host ? hostKind(host) : '';
  });

  // --- Ready sandboxes (ADR-0099) -------------------------------------------------------------

  protected readonly poolOpen = signal(false);

  protected onPoolSaved(updated: RunnerHost): void {
    this.company.replace(updated);
    this.notify.success(
      updated.pool?.settings
        ? `The ready sandboxes of ${updated.name} are saved`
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
    this.notify.success(`${host.name} is removed`, 'Its token no longer works.');
    await this.router.navigate(['/c', companyId, 'runner-hosts']);
    this.company.remove(host.id);
  }
}
