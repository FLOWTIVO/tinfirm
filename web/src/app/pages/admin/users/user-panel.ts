import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { updateUser } from '../../../api/generated/functions';
import type { User, UserUpdateRequest } from '../../../api/generated/models';
import { Notify } from '../../../core/notify';
import { Session } from '../../../core/session';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorAlert } from '../../../shared/error-alert';
import { PANEL } from '../../../shared/place/panel';
import { Fact } from '../../../shared/place/rows';
import { SwitchRow } from '../../../shared/place/switch-row';
import { SavedSwitch } from '../../../shared/saved-switch';
import { Time } from '../../../shared/time';
import { SIGN_IN_WORDS } from '../instance-view';

const LAST_ADMIN = {
  LAST_INSTANCE_ADMIN:
    'This is the last active instance admin. Make another user an instance admin first.',
};

/**
 * One user of the instance: how they sign in and since when, whether they are an instance admin, a
 * new password for who signs in with one, and the way to deactivate them or let them in again.
 */
@Component({
  selector: 'app-user-panel',
  imports: [ConfirmDialog, ErrorAlert, Fact, HlmButton, HlmSpinner, PANEL, SwitchRow, Time],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (user(); as u) {
      <app-panel
        width="narrow"
        testId="user-panel"
        [heading]="u.displayName"
        [open]="open()"
        (closed)="closed.emit()"
      >
        <dl>
          <div app-fact name="Email">{{ u.email }}</div>
          <div app-fact name="Signs in">{{ signsIn[u.authSource] }}</div>
          <div app-fact name="Last">
            @if (u.lastLoginAt) {
              <app-time mode="absolute" [value]="u.lastLoginAt" />
            } @else {
              Never
            }
          </div>
          <div app-fact name="Since"><app-time mode="day" [value]="u.createdAt" /></div>
          @if (!u.active) {
            <div app-fact name="State">Deactivated, so they can’t sign in</div>
          }
        </dl>
        <app-switch-row
          class="-mx-4 pt-2 @2xl:-mx-4.5"
          inputId="instance-admin"
          name="Instance admin"
          note="Manages users, licence and errors here, and can open any company"
          [on]="admin.on()"
          [disabled]="busy() || admin.saving()"
          (turned)="setInstanceAdmin(u, $event)"
        />
        <app-error-alert [message]="admin.error()" />
        @if (isMe()) {
          <p class="text-muted-foreground pt-3 text-[0.8125rem]" data-testid="not-yourself">
            This is you. Another instance admin has to deactivate you.
          </p>
        }
        <div panelFoot class="contents">
          @if (!isMe()) {
            @if (u.active) {
              <button
                hlmBtn
                variant="ghost"
                type="button"
                class="text-destructive md:me-auto"
                data-testid="deactivate"
                [disabled]="busy()"
                (click)="deactivation.ask(u)"
              >
                Deactivate
              </button>
            } @else {
              <button
                hlmBtn
                variant="outline"
                type="button"
                class="max-md:flex-1 md:me-auto"
                data-testid="activate"
                [disabled]="busy()"
                (click)="activate(u)"
              >
                @if (busy()) {
                  <hlm-spinner aria-hidden="true" />
                }
                Activate
              </button>
            }
          }
          @if (u.authSource === 'LOCAL') {
            <button
              hlmBtn
              variant="outline"
              type="button"
              class="max-md:flex-1"
              data-testid="set-password"
              (click)="password.emit()"
            >
              Set a password
            </button>
          } @else {
            <button
              hlmBtn
              variant="outline"
              type="button"
              class="max-md:flex-1"
              (click)="closed.emit()"
            >
              Close
            </button>
          }
        </div>
      </app-panel>
      <app-confirm-dialog
        confirmLabel="Deactivate"
        confirmTestId="confirm-deactivate"
        [open]="deactivation.open()"
        [heading]="'Deactivate ' + u.displayName + '?'"
        [busy]="deactivation.busy()"
        [error]="deactivation.error()"
        (confirm)="deactivate()"
        (closed)="deactivation.close()"
      >
        Their sessions end right away and they can’t sign in until you activate them again. Their
        memberships stay.
      </app-confirm-dialog>
    }
  `,
})
export class UserPanel {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);
  private readonly session = inject(Session);

  readonly open = input.required<boolean>();
  readonly user = input.required<User | null>();
  /** What the server answered after a change. */
  readonly changed = output<User>();
  /** A new password for them, in a panel of its own. */
  readonly password = output<void>();
  readonly closed = output<void>();

  protected readonly signsIn = SIGN_IN_WORDS;
  protected readonly isMe = computed(() => this.user()?.id === this.session.user()?.id);
  protected readonly busy = signal(false);
  protected readonly admin = new SavedSwitch(
    () => this.user()?.instanceAdmin ?? false,
    (instanceAdmin) => this.update(this.user()!, { instanceAdmin }),
    LAST_ADMIN,
  );
  protected readonly deactivation = new Confirmation<User>();

  private async update(user: User, body: UserUpdateRequest): Promise<User> {
    this.busy.set(true);
    try {
      const updated = await this.api.invoke(updateUser, { userId: user.id, body });
      this.changed.emit(updated);
      return updated;
    } finally {
      this.busy.set(false);
    }
  }

  protected async setInstanceAdmin(user: User, value: boolean): Promise<void> {
    await this.admin.turn(value);
    if (this.admin.error()) return;
    this.notify.success(
      value
        ? `${user.displayName} is now an instance admin`
        : `${user.displayName} is no longer an instance admin`,
    );
    if (!value && this.isMe()) {
      // These pages are no longer the reader's.
      await this.session.refresh();
      await this.router.navigate(['/']);
    }
  }

  protected async activate(user: User): Promise<void> {
    try {
      const updated = await this.update(user, { active: true });
      this.notify.success(`${updated.displayName} can sign in again`);
      this.closed.emit();
    } catch (error) {
      this.notify.error(`Couldn’t activate ${user.displayName}`, error);
    }
  }

  protected async deactivate(): Promise<void> {
    const user = await this.deactivation.run(
      (subject) => this.update(subject, { active: false }),
      LAST_ADMIN,
    );
    if (!user) return;
    this.notify.success(`${user.displayName} deactivated`, 'Their sessions have ended.');
    this.closed.emit();
  }
}
