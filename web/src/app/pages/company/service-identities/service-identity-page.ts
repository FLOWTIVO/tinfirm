import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideIdCard,
  lucidePause,
  lucidePencil,
  lucidePlay,
  lucideTrash2,
  lucideUsers,
  lucideZap,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  deleteServiceIdentity,
  getPrincipalModelAccess,
  getServiceIdentity,
  resumeServiceIdentity,
  suspendServiceIdentity,
} from '../../../api/generated/functions';
import type { BorrowedCredential, ServiceIdentity } from '../../../api/generated/models';
import { problemMessage, toProblem } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { KillSwitchState } from '../../../core/kill-switch-state';
import { ListChanges } from '../../../core/list-changes';
import { mediaQuery, PHONE_SCREEN, THREE_COLUMNS } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { sameParams } from '../../../core/paged-resource';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ActionsMenu, type MenuAction } from '../../../shared/place/actions-menu';
import { BudgetLine } from '../../../shared/place/budget-line';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { THING } from '../../../shared/place/thing-page';
import { ReasonDialog } from '../../../shared/reason-dialog';
import { Time } from '../../../shared/time';
import { joinWords, plural } from '../../../shared/words';
import { NotFound } from '../../not-found';
import { IdentityTriggers } from '../triggers/identity-triggers';
import { IdentityCredentials } from './identity-credentials';
import { IdentityDialog } from './identity-dialog';
import { budgetView, IDENTITY_MESSAGES, identityState, identityUsers } from './identity-labels';
import { IdentityUsersDialog } from './identity-users-dialog';

/**
 * One service account, as the web app calls a service identity (the web plan §5; ADR-0072,
 * ADR-0146), on one screen: what it acts with on each system, its budget, and who and what uses it;
 * each opens in a panel or on its own page. Suspending it is its kill switch: everything that acts
 * as it or on its budget stops until it is resumed, which is then the page's main action. OWNER and
 * ADMIN only; the server answers 404 for anything else.
 */
@Component({
  selector: 'app-service-identity-page',
  imports: [
    ActionsMenu,
    BudgetLine,
    ConfirmDialog,
    ErrorState,
    HlmButton,
    HlmSpinner,
    IdentityCredentials,
    IdentityDialog,
    IdentityTriggers,
    IdentityUsersDialog,
    ListSkeleton,
    NgIcon,
    NgTemplateOutlet,
    NotFound,
    Notice,
    ReasonDialog,
    RouterLink,
    Time,
    ...PANEL,
    ...ROWS,
    ...THING,
  ],
  providers: [
    provideIcons({
      lucideIdCard,
      lucidePause,
      lucidePencil,
      lucidePlay,
      lucideTrash2,
      lucideUsers,
      lucideZap,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id() ?? '';
    @let si = identity();
    @if (notFound()) {
      <app-not-found />
    } @else {
      <ng-template #resumeButton>
        <button
          hlmBtn
          type="button"
          class="max-md:flex-1"
          data-testid="resume-identity"
          [disabled]="busy()"
          (click)="resume()"
        >
          @if (busy()) {
            <hlm-spinner aria-hidden="true" />
          } @else {
            <ng-icon name="lucidePlay" aria-hidden="true" />
          }
          Resume
        </button>
      </ng-template>

      <app-thing-page
        backLabel="service accounts"
        [back]="['/c', companyId, 'service-identities']"
        [beside]="beside()"
        [heading]="si?.name ?? 'Service account'"
      >
        @if (si) {
          <app-tile thingLead icon="lucideIdCard" [off]="suspended()" />
        }
        @if (si && state(); as st) {
          <ng-container thingState>
            <app-state data-testid="identity-status" [tone]="st.tone" [title]="st.text">{{
              st.word
            }}</app-state>
            @if (si.description) {
              <span class="truncate" data-testid="identity-description" [title]="si.description"
                >· {{ si.description }}</span
              >
            }
          </ng-container>
        }
        @if (si) {
          <ng-container thingActions>
            @if (suspended() && !phone()) {
              <ng-container [ngTemplateOutlet]="resumeButton" />
            }
            <app-actions-menu
              testId="identity-menu"
              [actions]="menu()"
              [heading]="si.name"
              (picked)="pick($event)"
            />
          </ng-container>
        }

        @if (identityRes.error() && !si) {
          <app-error-state
            class="block p-4"
            heading="Couldn't open this service account"
            [error]="identityRes.error()"
            [messages]="messages"
            (retry)="identityRes.reload()"
          />
        } @else if (!si) {
          <app-list-skeleton class="block p-4" label="Loading the service account" [rows]="5" />
        } @else {
          @if (suspended()) {
            <div class="border-b p-4">
              <app-notice data-testid="identity-suspended">
                <p class="font-semibold">
                  Suspended{{ suspendedBy() ? ' by ' + suspendedBy() : '' }}
                  @if (si.suspendedAt; as at) {
                    on <app-time mode="day" [value]="at" />
                  }
                </p>
                <p>
                  @if (si.suspensionReason; as reason) {
                    <span data-testid="identity-suspension-reason">“{{ reason }}”</span>
                  }
                  It acts for nothing and pays nothing. What uses it waits until you resume it.
                </p>
              </app-notice>
            </div>
          }

          <app-identity-credentials
            [companyId]="companyId"
            [identity]="si"
            (read)="borrowed.set($event)"
          />

          <app-row-group class="border-t" heading="Budget" data-testid="identity-budget">
            <li>
              @if (budgetParts(); as b) {
                @if (b.configured) {
                  <a
                    app-budget-line
                    opens
                    data-testid="identity-budget-line"
                    [amount]="b.amount"
                    [of]="b.of"
                    [note]="b.resets"
                    [spent]="b.spent"
                    [routerLink]="['/c', companyId, 'budgets']"
                    [queryParams]="{ open: si.id }"
                  ></a>
                } @else {
                  <p
                    class="text-muted-foreground px-4 py-3.5 text-sm text-pretty @2xl:px-4.5"
                    data-testid="identity-budget-line"
                  >
                    The company’s model gateway is not set up yet, so no budget pays for anything.
                  </p>
                }
              } @else {
                <p class="text-muted-foreground px-4 py-3.5 text-sm @2xl:px-4.5" role="status">
                  {{ budget.error() ? budgetError() : 'Loading the budget…' }}
                </p>
              }
            </li>
          </app-row-group>

          <app-row-group class="border-t" heading="Used by">
            <li>
              <button
                app-setting
                wrap
                type="button"
                icon="lucideUsers"
                name="Groups that may use it"
                data-testid="edit-users"
                [value]="users()"
                (click)="usersOpen.set(true)"
              ></button>
            </li>
            <li>
              <button
                app-setting
                type="button"
                icon="lucideZap"
                name="Triggers"
                data-testid="identity-triggers-open"
                [value]="triggersLine()"
                (click)="triggersOpen.set(true)"
              ></button>
            </li>
          </app-row-group>
        }

        @if (suspended() && phone()) {
          <div thingFoot class="flex min-w-0 flex-1">
            <ng-container [ngTemplateOutlet]="resumeButton" />
          </div>
        }
      </app-thing-page>

      @if (si) {
        <app-identity-dialog [(open)]="editOpen" [identity]="si" (saved)="onSaved($event)" />
        <app-identity-users-dialog
          [(open)]="usersOpen"
          [companyId]="companyId"
          [identity]="si"
          (saved)="onUsers($event)"
        />
        <app-panel
          bare
          testId="identity-triggers-dialog"
          heading="Triggers that use it"
          [open]="triggersOpen()"
          (closed)="triggersOpen.set(false)"
        >
          <app-identity-triggers
            [companyId]="companyId"
            [principalId]="si.id"
            [name]="si.name"
            (count)="triggerCount.set($event)"
          />
        </app-panel>
        <app-reason-dialog
          testId="suspend-dialog"
          label="Why"
          note="Kept with it, for the other admins."
          confirmLabel="Suspend"
          description="It acts for nothing and pays nothing until you resume it. Turns running as it or on its budget stop now. Others who are lent the same accounts go on."
          [heading]="'Suspend ' + si.name + '?'"
          [required]="false"
          [destructive]="false"
          [open]="suspending()"
          [busy]="busy()"
          [error]="suspendError()"
          (confirm)="suspend($event)"
          (closed)="suspending.set(false)"
        />
        <app-confirm-dialog
          confirmTestId="confirm-delete-identity"
          testId="delete-identity-dialog"
          [blocked]="bots().length > 0"
          [busy]="deleting.busy()"
          [confirmLabel]="'Delete ' + si.name"
          [error]="deleting.error()"
          [heading]="'Delete ' + si.name + '?'"
          [open]="deleting.open()"
          (confirm)="confirmDelete()"
          (closed)="deleting.close()"
        >
          @if (bots().length > 0) {
            It is the bot of {{ joinWords(bots()) }}. Give the chat another bot first, in its Setup.
          } @else {
            Its budget goes.
            @if (triggerCount(); as n) {
              {{ plural(n, 'trigger uses', 'triggers use') }} it: it cannot be deleted while one of
              them is on.
            }
            What it borrowed stays on each system, lent to whoever else uses it. This cannot be
            undone.
          }
        </app-confirm-dialog>
      }
    }
  `,
})
export class ServiceIdentityPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);
  private readonly lists = inject(ListChanges);
  private readonly killSwitches = inject(KillSwitchState);
  protected readonly current = inject(CurrentCompany);

  /** The route's `:principalId`: a service account is a principal. */
  readonly principalId = input.required<string>();

  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly beside = mediaQuery(THREE_COLUMNS);
  protected readonly messages = IDENTITY_MESSAGES;
  protected readonly joinWords = joinWords;
  protected readonly plural = plural;

  private readonly key = computed(
    () => {
      const companyId = this.current.id();
      return companyId ? { companyId, serviceIdentityId: this.principalId() } : undefined;
    },
    { equal: sameParams },
  );
  protected readonly identityRes = resource({
    params: () => this.key(),
    loader: ({ params }) => this.api.invoke(getServiceIdentity, params),
  });
  /** The service account as last read or changed here. */
  protected readonly identity = linkedSignal<ServiceIdentity | undefined>(() => {
    const value = this.identityRes.hasValue() ? this.identityRes.value() : undefined;
    return value?.id === this.principalId() ? value : undefined;
  });
  protected readonly notFound = computed(() => toProblem(this.identityRes.error()).status === 404);
  protected readonly suspended = computed(() => this.identity()?.status === 'SUSPENDED');
  protected readonly state = computed(() => {
    const identity = this.identity();
    return identity ? identityState(identity) : null;
  });
  protected readonly users = computed(() => {
    const identity = this.identity();
    return identity ? identityUsers(identity) : '';
  });
  /** Who suspended it, which the company's kill switches say. */
  protected readonly suspendedBy = computed(() => {
    const switches = this.killSwitches.switches;
    if (!this.suspended() || !switches.hasValue()) return '';
    return (
      switches
        .value()
        ?.switches.find(
          (k) => k.kind === 'SERVICE_IDENTITY_SUSPENDED' && k.targetId === this.principalId(),
        )?.byName ?? ''
    );
  });

  /** What it borrows, once read; empty again for another service account. */
  protected readonly borrowed = linkedSignal<string, readonly BorrowedCredential[]>({
    source: this.principalId,
    computation: () => [],
  });
  /** The chats whose bot it is, which keep it from being deleted. */
  protected readonly bots = computed(() =>
    this.borrowed()
      .filter((item) => item.bot)
      .map((item) => item.system.name),
  );
  /** How many triggers use it, once they are read. */
  protected readonly triggerCount = linkedSignal<string, number | null>({
    source: this.principalId,
    computation: () => null,
  });
  protected readonly triggersLine = computed(() => {
    const n = this.triggerCount();
    if (n === null) return '';
    return n ? `${plural(n, 'acts', 'act')} as it or ${n === 1 ? 'pays' : 'pay'} with it` : 'None';
  });

  protected readonly budget = resource({
    params: () => {
      const key = this.key();
      return key ? { companyId: key.companyId, principalId: key.serviceIdentityId } : undefined;
    },
    loader: ({ params }) => this.api.invoke(getPrincipalModelAccess, params),
  });
  protected readonly budgetParts = computed(() =>
    this.budget.hasValue() ? budgetView(this.budget.value()) : null,
  );
  protected readonly budgetError = computed(() =>
    problemMessage(this.budget.error(), {
      GATEWAY_NOT_CONFIGURED: 'The company’s model gateway is not set up yet.',
    }),
  );

  // --- What can be done -----------------------------------------------------------------------

  protected readonly menu = computed<MenuAction[]>(() => [
    { id: 'edit-identity', label: 'Change its name or description', icon: 'lucidePencil' },
    ...(this.suspended()
      ? []
      : [
          {
            id: 'suspend-identity',
            label: 'Suspend',
            icon: 'lucidePause',
            note: 'It acts for nothing until you resume it',
          },
        ]),
    { id: 'delete-identity', label: 'Delete', icon: 'lucideTrash2', danger: true },
  ]);

  protected pick(action: string): void {
    const identity = this.identity();
    if (!identity) return;
    switch (action) {
      case 'edit-identity':
        this.editOpen.set(true);
        return;
      case 'suspend-identity':
        this.suspendError.set(null);
        this.suspending.set(true);
        return;
      case 'delete-identity':
        this.deleting.ask(identity);
        return;
      default:
    }
  }

  protected readonly editOpen = signal(false);
  protected readonly usersOpen = signal(false);
  protected readonly triggersOpen = signal(false);

  private changed(identity: ServiceIdentity): void {
    this.identity.set(identity);
    this.lists.changed('service-accounts');
  }

  protected onSaved(identity: ServiceIdentity): void {
    this.changed(identity);
    this.notify.success(`${identity.name} is saved`);
  }

  protected onUsers(identity: ServiceIdentity): void {
    this.changed(identity);
    this.notify.success(`${identity.name} may be used by ${this.whoMay(identity)}`);
  }

  private whoMay(identity: ServiceIdentity): string {
    return identity.userGroups?.length ? identityUsers(identity) : 'the Owner only';
  }

  // --- Suspend, resume, delete ----------------------------------------------------------------

  protected readonly suspending = signal(false);
  protected readonly suspendError = signal<string | null>(null);
  protected readonly busy = signal(false);

  protected async suspend(reason: string): Promise<void> {
    const key = this.key();
    if (!key || this.busy()) return;
    this.busy.set(true);
    this.suspendError.set(null);
    try {
      const updated = await this.api.invoke(suspendServiceIdentity, {
        ...key,
        body: reason ? { reason } : {},
      });
      this.suspending.set(false);
      this.changed(updated);
      this.killSwitches.reload();
      this.notify.success(
        `${updated.name} is suspended`,
        'Nothing acts as it or on its budget now.',
      );
    } catch (error) {
      this.suspendError.set(problemMessage(error, IDENTITY_MESSAGES));
    } finally {
      this.busy.set(false);
    }
  }

  protected async resume(): Promise<void> {
    const key = this.key();
    if (!key || this.busy()) return;
    this.busy.set(true);
    try {
      const updated = await this.api.invoke(resumeServiceIdentity, key);
      this.changed(updated);
      this.killSwitches.reload();
      this.notify.success(`${updated.name} is active again`);
    } catch (error) {
      this.notify.error(
        `Couldn't resume ${this.identity()?.name ?? 'it'}`,
        error,
        IDENTITY_MESSAGES,
      );
    } finally {
      this.busy.set(false);
    }
  }

  protected readonly deleting = new Confirmation<ServiceIdentity>();

  protected async confirmDelete(): Promise<void> {
    const key = this.key();
    if (!key) return;
    const identity = await this.deleting.run(
      () => this.api.invoke(deleteServiceIdentity, key),
      IDENTITY_MESSAGES,
    );
    if (!identity) return;
    this.notify.success(`${identity.name} is deleted`);
    this.lists.changed('service-accounts');
    await this.router.navigate(['/c', key.companyId, 'service-identities']);
  }
}
