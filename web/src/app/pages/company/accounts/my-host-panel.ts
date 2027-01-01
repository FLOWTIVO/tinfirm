import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideTrash2 } from '@ng-icons/lucide';
import { Api } from '../../../api/generated/api';
import { deleteRunnerHost } from '../../../api/generated/functions';
import type { RunnerHost } from '../../../api/generated/models';
import { Notify } from '../../../core/notify';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';
import { PANEL, PANEL_ACTION } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import type { HostCapacity } from '../../../shared/runner-hosts/host-capacity';
import { RunnerHostDetails } from '../../../shared/runner-hosts/runner-host-details';
import { hostKind, hostState } from '../../../shared/runner-hosts/runner-host-view';
import { plural } from '../../../shared/words';

/**
 * One of the reader's own runner hosts (plan §5), in a panel over You, Accounts: its details, how
 * many runs it takes at a time, and removing it, which the server refuses while it runs, in any
 * company (`RUNNER_HOST_HAS_ACTIVE_RUNS`). It runs only its owner's conversations, in every company
 * they belong to (ADR-0092).
 */
@Component({
  selector: 'app-my-host-panel',
  imports: [ConfirmDialog, NgIcon, RunnerHostDetails, ...PANEL, ...ROWS],
  providers: [provideIcons({ lucideTrash2 })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'hidden' },
  template: `
    @let h = shown();
    <app-panel
      bare
      testId="host-panel"
      width="narrow"
      [heading]="h?.name ?? 'Runner host'"
      [open]="!!host()"
      (closed)="closed.emit()"
    >
      @if (h && state(); as st) {
        <p
          class="text-muted-foreground flex flex-wrap items-center gap-x-1.5 border-b px-4 pb-3 text-[0.8125rem]"
        >
          <app-state data-testid="host-state" [tone]="st.tone">{{ st.word }}</app-state>
          @if (st.standing === 'OFFLINE') {
            <span>{{ st.text }}</span>
          }
          @if (kind()) {
            <span>· {{ kind() }}</span>
          }
        </p>
        <app-runner-host-details
          [host]="h"
          [editable]="true"
          [desired]="capacity().desired(h)"
          [capacityError]="capacity().error(h)"
          (capacityChange)="capacity().set(h, $event)"
        />
        <p class="text-muted-foreground border-t px-4 py-3 text-[0.8125rem] text-pretty">
          It runs only your own conversations, in every company you belong to, with the same limit
          and subscriptions. A new limit never stops a run that is at work.
        </p>
        <div class="border-t px-4 py-2">
          <button
            type="button"
            data-testid="host-remove"
            [class]="action + ' text-destructive w-full'"
            (click)="ask(h)"
          >
            <ng-icon class="text-lg" name="lucideTrash2" aria-hidden="true" />
            Remove this host
          </button>
        </div>
      }
    </app-panel>

    @let r = removing.subject();
    <app-confirm-dialog
      confirmLabel="Remove"
      confirmTestId="confirm-remove-host"
      errorTestId="remove-host-error"
      testId="remove-host-dialog"
      [blocked]="(r?.activeRuns ?? 0) > 0"
      [busy]="removing.busy()"
      [error]="removing.error()"
      [heading]="'Remove ' + r?.name + '?'"
      [open]="removing.open()"
      (confirm)="confirmRemove()"
      (closed)="removing.close()"
    >
      @if (r && r.activeRuns > 0) {
        {{ plural(r.activeRuns, 'run is', 'runs are') }} at work on it. Cancel them or wait for them
        to finish, then remove it.
      } @else {
        Its token stops working at once, in every company you belong to. Conversations its
        subscriptions pay for wait until another host of yours can run them. You can add it again
        later.
      }
    </app-confirm-dialog>
  `,
})
export class MyHostPanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  /** The host that is open, as last read; null while none is. */
  readonly host = input.required<RunnerHost | null>();
  readonly capacity = input.required<HostCapacity>();

  readonly closed = output<void>();
  /** A host is removed, by its id. */
  readonly removed = output<string>();

  protected readonly action = PANEL_ACTION;
  protected readonly plural = plural;

  /** The one that is open, or was: its text stays while the panel closes. */
  protected readonly shown = linkedSignal<RunnerHost | null, RunnerHost | null>({
    source: this.host,
    computation: (host, before) => host ?? before?.value ?? null,
  });
  protected readonly state = computed(() => {
    const host = this.shown();
    return host ? hostState(host) : null;
  });
  protected readonly kind = computed(() => {
    const host = this.shown();
    return host ? hostKind(host) : '';
  });

  protected readonly removing = new Confirmation<RunnerHost>();

  protected ask(host: RunnerHost): void {
    this.closed.emit();
    this.removing.ask(host);
  }

  protected async confirmRemove(): Promise<void> {
    const host = await this.removing.run((host) =>
      this.api.invoke(deleteRunnerHost, { companyId: this.companyId(), runnerHostId: host.id }),
    );
    if (!host) return;
    this.removed.emit(host.id);
    this.notify.success(`${host.name} is removed`, 'Its token no longer works.');
  }
}
