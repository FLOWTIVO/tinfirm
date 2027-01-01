import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  connectTelegramBot,
  disconnectTelegramBot,
  getNotificationSettings,
} from '../../../api/generated/functions';
import type { NotificationSettings } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorAlert } from '../../../shared/error-alert';
import { Field } from '../../../shared/place/field';
import { PANEL } from '../../../shared/place/panel';
import { Fact } from '../../../shared/place/rows';
import { Time } from '../../../shared/time';
import { plural } from '../../../shared/words';

/** The form of a bot's token, as @BotFather shows it: digits, a colon, 30 characters or more. */
const TOKEN = /^\d{5,20}:[A-Za-z0-9_-]{30,}$/;

/**
 * The company's own Telegram bot (ADR-0133): its token connects it, and goes to the vault; a
 * connected one is shown with who started it, takes a new token, and is disconnected after a
 * question.
 */
@Component({
  selector: 'app-telegram-panel',
  imports: [ConfirmDialog, ErrorAlert, Fact, Field, HlmButton, HlmInput, HlmSpinner, PANEL, Time],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="telegram-panel"
      [heading]="bot().connected ? 'Telegram' : 'Connect Telegram'"
      [open]="open()"
      (closed)="closed.emit()"
    >
      @if (bot(); as b) {
        <div class="flex flex-col gap-4">
          @if (b.connected) {
            <dl>
              <div app-fact name="Bot">
                <span data-testid="telegram-bot">&#64;{{ b.botUsername }}</span>
              </div>
              <div app-fact name="Members">
                {{ b.members === 0 ? 'Nobody has started it yet' : started(b.members) }}
              </div>
              @if (b.lastFailure; as failure) {
                <div app-fact name="Last failure">
                  <span class="text-destructive" data-testid="telegram-failure"
                    >{{ failure.reason }}, <app-time [value]="failure.at"
                  /></span>
                </div>
              }
            </dl>
          }
          <form id="telegram-form" novalidate (submit)="connect($event)">
            <app-field
              for="telegram-token"
              [label]="b.connected ? 'A new token' : 'Token of your bot'"
              [error]="
                invalid()
                  ? 'A token is digits, a colon, then letters: copy the whole of it from @BotFather.'
                  : null
              "
            >
              <input
                hlmInput
                id="telegram-token"
                type="password"
                class="font-mono"
                autocomplete="off"
                spellcheck="false"
                placeholder="123456789:AA…"
                [value]="token()"
                [disabled]="busy()"
                (input)="type($any($event.target).value)"
              />
              <ng-container fieldHint>
                @if (b.connected) {
                  The same bot keeps its members. Another bot’s token disconnects them, and each has
                  to start the new bot.
                } @else {
                  Make a bot for Tinfirm alone: in Telegram, write /newbot to
                  <a
                    class="text-primary font-semibold underline-offset-4 hover:underline"
                    href="https://t.me/BotFather"
                    target="_blank"
                    rel="noopener noreferrer"
                    >&#64;BotFather</a
                  >, then paste the token it gives you.
                }
              </ng-container>
            </app-field>
          </form>
          @if (!b.connected) {
            <p class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem]">
              Each member then starts the bot once, from their notifications. Telegram can read
              these messages.
            </p>
          }
          <app-error-alert testId="telegram-error" [message]="error()" />
        </div>
      }
      <div panelFoot class="contents">
        @if (bot().connected) {
          <button
            hlmBtn
            variant="ghost"
            type="button"
            class="text-destructive md:me-auto"
            data-testid="telegram-disconnect"
            [disabled]="busy()"
            (click)="disconnecting.ask(bot())"
          >
            Disconnect
          </button>
        }
        <button
          hlmBtn
          type="submit"
          form="telegram-form"
          class="max-md:flex-1"
          data-testid="telegram-connect"
          [disabled]="busy() || !token().trim()"
        >
          @if (busy()) {
            <hlm-spinner aria-hidden="true" />
          }
          {{ bot().connected ? 'Replace the token' : 'Connect' }}
        </button>
      </div>
    </app-panel>

    <app-confirm-dialog
      heading="Disconnect @{{ disconnecting.subject()?.botUsername }}?"
      confirmLabel="Disconnect"
      confirmTestId="telegram-disconnect-confirm"
      [open]="disconnecting.open()"
      [busy]="disconnecting.busy()"
      [error]="disconnecting.error()"
      (confirm)="disconnect()"
      (closed)="disconnecting.close()"
    >
      Tinfirm deletes the bot’s token and every member’s link to it. To go on later, connect a bot
      again and have each member start it.
    </app-confirm-dialog>
  `,
})
export class TelegramPanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);

  readonly open = input.required<boolean>();
  readonly settings = input.required<NotificationSettings>();
  readonly changed = output<NotificationSettings>();
  readonly closed = output<void>();

  protected readonly bot = computed(() => this.settings().telegram);
  /** Empty again each time the panel opens. */
  protected readonly token = linkedSignal({ source: this.open, computation: () => '' });
  protected readonly invalid = linkedSignal({ source: this.open, computation: () => false });
  protected readonly error = linkedSignal<boolean, string | null>({
    source: this.open,
    computation: () => null,
  });
  protected readonly busy = signal(false);
  protected readonly disconnecting = new Confirmation<NotificationSettings['telegram']>();

  protected started(members: number): string {
    return members === 1 ? '1 has started it' : `${members} have started it`;
  }

  protected type(value: string): void {
    this.token.set(value);
    this.invalid.set(false);
  }

  protected async connect(event: Event): Promise<void> {
    event.preventDefault();
    const companyId = this.current.id();
    const token = this.token().trim();
    if (!companyId || this.busy()) return;
    this.invalid.set(!TOKEN.test(token));
    if (this.invalid()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const saved = await this.api.invoke(connectTelegramBot, { companyId, body: { token } });
      this.changed.emit(saved);
      this.notify.success(
        'Telegram connected',
        `Members start @${saved.telegram.botUsername} from their Notifications page.`,
      );
      this.closed.emit();
    } catch (error) {
      this.error.set(
        problemMessage(error, {
          GATEWAY_UNREACHABLE: 'Telegram did not answer. Try again in a minute.',
        }),
      );
    } finally {
      this.busy.set(false);
    }
  }

  protected async disconnect(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId) return;
    let saved: NotificationSettings | undefined;
    const done = await this.disconnecting.run(async () => {
      await this.api.invoke(disconnectTelegramBot, { companyId });
      saved = await this.api.invoke(getNotificationSettings, { companyId });
    });
    if (!done || !saved) return;
    this.changed.emit(saved);
    this.notify.success('Telegram disconnected', `It had ${plural(done.members, 'member')}.`);
    this.closed.emit();
  }
}
