import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmAlertDialogImports } from '@spartan-ng/helm/alert-dialog';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { Api } from '../../../api/generated/api';
import {
  connectTelegramBot,
  disconnectTelegramBot,
  getNotificationSettings,
  putNotificationSettings,
} from '../../../api/generated/functions';
import type {
  ChatNotificationSettings,
  NotificationChannel,
  NotificationSettings,
  NotificationSettingsRequest,
} from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { ErrorState } from '../../../shared/error-state';
import { plural } from '../../../shared/labels';
import { Time } from '../../../shared/time';
import { SettingRow } from './setting-row';
import { SettingsData } from './settings-data';

/** The channels that carry notifications now, as the settings' index says it: "Email and Telegram". */
export function notificationsDetail(settings: NotificationSettings | null | undefined): string {
  if (!settings) return '';
  const on = [
    settings.email.enabled ? 'email' : null,
    settings.push.enabled ? 'push' : null,
    settings.slack.enabled ? 'Slack' : null,
    settings.teams.enabled ? 'Teams' : null,
    settings.telegram.connected ? 'Telegram' : null,
  ].filter((name) => name !== null);
  if (on.length === 0) return 'Inbox only';
  const names = on.length > 1 ? `${on.slice(0, -1).join(', ')} and ${on.at(-1)}` : on[0];
  return names[0].toUpperCase() + names.slice(1);
}

/** The channels with a switch; Telegram is on while its bot is connected. */
type Switched = Exclude<NotificationChannel, 'TELEGRAM'>;

const SWITCHES: Record<Switched, { name: string; field: keyof NotificationSettingsRequest }> = {
  EMAIL: { name: 'Email', field: 'emailEnabled' },
  PUSH: { name: 'Push', field: 'pushEnabled' },
  SLACK: { name: 'Slack', field: 'slackEnabled' },
  TEAMS: { name: 'Teams', field: 'teamsEnabled' },
};

/** The form of a bot's token, as @BotFather shows it: digits, a colon, 30 characters or more. */
const TOKEN = /^\d{5,20}:[A-Za-z0-9_-]{30,}$/;

/**
 * The settings' Notifications section (ADR-0133): the channels that carry what agents tell people
 * out of Tinfirm. Email goes through the deployment's mail server, push through the browsers' own
 * push services, Slack and Teams through the Tinfirm bot of the company's system of that kind,
 * Telegram through a bot of the company's, whose token goes to the vault. Each member
 * then has every channel on or off for themselves; the inbox shows every message anyway. A switch
 * saves at once.
 */
@Component({
  selector: 'app-notification-settings',
  imports: [
    RouterLink,
    NgIcon,
    HlmAlertImports,
    HlmAlertDialogImports,
    HlmButton,
    HlmInput,
    HlmSkeleton,
    HlmSpinner,
    HlmSwitchImports,
    ErrorState,
    SettingRow,
    Time,
  ],
  providers: [provideIcons({ lucideCircleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-col gap-5" data-testid="notification-settings">
      <p class="text-muted-foreground max-w-3xl px-1 text-sm text-pretty">
        An agent whose editor allows it can tell people that something is done or needs them. It
        reaches only the person of its conversation, or its trigger’s author or team. Every message
        is in their inbox; the channels below carry it further, to the members who have them on.
      </p>
      @if (loading()) {
        <hlm-skeleton class="h-72 w-full rounded-xl" aria-busy="true" />
      } @else if (data.notifications.error()) {
        <app-error-state
          [error]="data.notifications.error()"
          heading="Couldn’t load the notification settings"
          (retry)="data.notifications.reload()"
        />
      } @else if (saved(); as s) {
        <section class="bg-card rounded-xl border" aria-labelledby="notifications-title">
          <div class="px-4 pt-4 pb-3.5 sm:px-5">
            <h2 id="notifications-title" class="text-base font-bold">Channels</h2>
            <p class="text-muted-foreground mt-0.5 text-sm" data-testid="notifying-agents">
              @if (s.agents === 0) {
                No agent may notify people yet. Allow it on an agent’s page, under Notifications.
              } @else {
                {{ agentsText(s.agents) }}
              }
              <a
                class="text-primary font-semibold underline underline-offset-4"
                [routerLink]="['/c', companyId(), 'agents']"
                >Agents</a
              >
            </p>
          </div>

          <app-setting-row rowId="email-channel" kind="switch" label="Email">
            <span help>
              @if (s.email.configured) {
                From {{ s.email.from }} to each member’s own address, until they switch it off.
                @if (s.email.enabled) {
                  <span class="block" data-testid="email-members">{{
                    membersText(s.email.members)
                  }}</span>
                }
                @if (s.email.lastFailure; as failure) {
                  <span class="text-destructive block" data-testid="email-failure"
                    >Last failure <app-time [value]="failure.at" />: {{ failure.reason }}</span
                  >
                }
              } @else {
                <span data-testid="email-unconfigured"
                  >This Tinfirm has no mail server. Whoever runs it sets
                  <code>TINFIRM_MAIL_HOST</code>;
                  <a
                    class="text-primary font-semibold underline underline-offset-4"
                    href="https://docs.tinfirm.com/admin-guide/notifications/"
                    target="_blank"
                    rel="noopener noreferrer"
                    >the documentation says how</a
                  >.</span
                >
              }
            </span>
            <span
              class="text-muted-foreground text-[0.8125rem] font-semibold"
              aria-hidden="true"
              data-testid="email-channel-state"
              >{{ on().EMAIL ? 'On' : 'Off' }}</span
            >
            <hlm-switch
              inputId="email-channel"
              aria-label="Send notifications by email"
              aria-describedby="email-channel-help"
              [checked]="on().EMAIL"
              [disabled]="saving() !== null || (!s.email.configured && !s.email.enabled)"
              (checkedChange)="toggle('EMAIL', $event)"
            />
          </app-setting-row>

          <app-setting-row rowId="push-channel" kind="switch" label="Browser and phone push">
            <span help
              >To the browsers and phones a member switches it on for. The browser’s maker (Google,
              Apple, Mozilla or Microsoft) carries each message, encrypted so that it cannot read
              it.
              @if (s.push.enabled) {
                <span class="block" data-testid="push-members">{{
                  membersText(s.push.members)
                }}</span>
              }
              @if (s.push.lastFailure; as failure) {
                <span class="text-destructive block" data-testid="push-failure"
                  >Last failure <app-time [value]="failure.at" />: {{ failure.reason }}</span
                >
              }
            </span>
            <span
              class="text-muted-foreground text-[0.8125rem] font-semibold"
              aria-hidden="true"
              data-testid="push-channel-state"
              >{{ on().PUSH ? 'On' : 'Off' }}</span
            >
            <hlm-switch
              inputId="push-channel"
              aria-label="Send push notifications"
              aria-describedby="push-channel-help"
              [checked]="on().PUSH"
              [disabled]="saving() !== null"
              (checkedChange)="toggle('PUSH', $event)"
            />
          </app-setting-row>

          @for (chat of chats(); track chat.channel) {
            <app-setting-row [rowId]="chat.id + '-channel'" kind="switch" [label]="chat.name">
              <span help>
                @if (chat.settings.chats.length > 0) {
                  Through the Tinfirm bot of
                  <b
                    class="text-foreground font-semibold"
                    [attr.data-testid]="chat.id + '-chats'"
                    >{{ chat.settings.chats.join(', ') }}</b>, to members who linked their
                  {{ chat.name }} user, until they switch it off. {{ chat.name }} can read these
                  messages.
                  @if (chat.settings.enabled) {
                    <span class="block" [attr.data-testid]="chat.id + '-members'">{{
                      membersText(chat.settings.members)
                    }}</span>
                  }
                } @else {
                  <span [attr.data-testid]="chat.id + '-unavailable'"
                    >No {{ chat.name }} system with a working Tinfirm bot. Add one, or resume it,
                    under
                    <a
                      class="text-primary font-semibold underline underline-offset-4"
                      [routerLink]="['/c', companyId(), 'systems']"
                      >Systems</a
                    >.</span
                  >
                }
                @if (chat.settings.lastFailure; as failure) {
                  <span class="text-destructive block" [attr.data-testid]="chat.id + '-failure'"
                    >Last failure <app-time [value]="failure.at" />: {{ failure.reason }}</span
                  >
                }
              </span>
              <span
                class="text-muted-foreground text-[0.8125rem] font-semibold"
                aria-hidden="true"
                [attr.data-testid]="chat.id + '-channel-state'"
                >{{ on()[chat.channel] ? 'On' : 'Off' }}</span
              >
              <hlm-switch
                [inputId]="chat.id + '-channel'"
                [aria-label]="'Send notifications by ' + chat.name"
                [aria-describedby]="chat.id + '-channel-help'"
                [checked]="on()[chat.channel]"
                [disabled]="
                  saving() !== null || (chat.settings.chats.length === 0 && !chat.settings.enabled)
                "
                (checkedChange)="toggle(chat.channel, $event)"
              />
            </app-setting-row>
          }

          @if (s.telegram.connected && !replacing()) {
            <app-setting-row rowId="telegram-channel" kind="switch" label="Telegram">
              <span help
                >Through your bot
                <b class="text-foreground font-semibold" data-testid="telegram-bot"
                  >&#64;{{ s.telegram.botUsername }}</b
                >, to members who start it from their Notifications page. Telegram can read these
                messages.
                <span class="block" data-testid="telegram-members">{{
                  membersText(s.telegram.members)
                }}</span>
                @if (s.telegram.lastFailure; as failure) {
                  <span class="text-destructive block" data-testid="telegram-failure"
                    >Last failure <app-time [value]="failure.at" />: {{ failure.reason }}</span
                  >
                }
              </span>
              <div class="flex flex-wrap justify-end gap-2">
                <button
                  hlmBtn
                  variant="ghost"
                  size="sm"
                  type="button"
                  class="max-md:h-11"
                  data-testid="telegram-replace"
                  [disabled]="saving() !== null"
                  (click)="replacing.set(true)"
                >
                  Replace token
                </button>
                <button
                  hlmBtn
                  variant="outline"
                  size="sm"
                  type="button"
                  class="max-md:h-11"
                  data-testid="telegram-disconnect"
                  [disabled]="saving() !== null"
                  (click)="confirming.set(true)"
                >
                  Disconnect
                </button>
              </div>
            </app-setting-row>
          } @else {
            <app-setting-row rowId="telegram-channel" label="Telegram" for="telegram-token">
              <span help
                >Make a bot for Tinfirm alone: in Telegram, write /newbot to
                <a
                  class="text-primary font-semibold underline underline-offset-4"
                  href="https://t.me/BotFather"
                  target="_blank"
                  rel="noopener noreferrer"
                  >&#64;BotFather</a
                >, then paste the token it gives you. Telegram can read these messages.</span
              >
              <form
                class="flex w-full max-w-md flex-wrap items-center gap-2"
                novalidate
                data-testid="telegram-form"
                (submit)="connect($event)"
              >
                <input
                  hlmInput
                  id="telegram-token"
                  type="password"
                  autocomplete="off"
                  spellcheck="false"
                  placeholder="123456789:AA…"
                  class="min-w-0 flex-1 font-mono"
                  aria-describedby="telegram-channel-help"
                  [attr.aria-invalid]="tokenInvalid()"
                  [value]="token()"
                  [disabled]="saving() !== null"
                  (input)="token.set($any($event.target).value)"
                />
                <button
                  hlmBtn
                  type="submit"
                  data-testid="telegram-connect"
                  [disabled]="saving() !== null || !token().trim()"
                >
                  @if (saving() === 'TELEGRAM') {
                    <hlm-spinner aria-hidden="true" />
                  }
                  {{ replacing() ? 'Replace' : 'Connect' }}
                </button>
                @if (replacing()) {
                  <button hlmBtn variant="ghost" type="button" (click)="cancelReplace()">
                    Cancel
                  </button>
                }
              </form>
              @if (tokenInvalid()) {
                <p class="text-destructive text-xs" role="alert" data-testid="telegram-invalid">
                  A token is digits, a colon, then letters: copy the whole of it from
                  &#64;BotFather.
                </p>
              }
              @if (replacing()) {
                <p class="text-muted-foreground text-xs text-pretty">
                  A new token of the same bot keeps every member connected. Another bot’s token
                  disconnects them, and each has to start the new bot.
                </p>
              }
            </app-setting-row>
          }
        </section>
        @if (error(); as message) {
          <div hlmAlert variant="destructive" data-testid="notification-settings-error">
            <ng-icon name="lucideCircleAlert" aria-hidden="true" />
            <p hlmAlertDescription>{{ message }}</p>
          </div>
        }
        <p class="text-muted-foreground max-w-3xl px-1 text-sm text-pretty">
          Outside Tinfirm a message carries its text only for data of the Standard level. Above it,
          it says only that something waits, with a link. Each member chooses their own channels
          under
          <a
            class="text-primary font-semibold underline underline-offset-4"
            [routerLink]="['/c', companyId(), 'notifications']"
            >their notifications</a
          >.
        </p>
      }
    </div>

    <hlm-alert-dialog [state]="confirming() ? 'open' : 'closed'" (closed)="confirming.set(false)">
      <hlm-alert-dialog-content *hlmAlertDialogPortal="let ctx">
        <hlm-alert-dialog-header>
          <h2 hlmAlertDialogTitle>Disconnect &#64;{{ saved()?.telegram?.botUsername }}?</h2>
          <p hlmAlertDialogDescription>
            Tinfirm deletes the bot’s token and every member’s link to it ({{
              membersText(saved()?.telegram?.members ?? 0)
            }}). To go on later, connect a bot again and have each member start it.
          </p>
        </hlm-alert-dialog-header>
        <hlm-alert-dialog-footer>
          <button hlmAlertDialogCancel [disabled]="saving() !== null">Cancel</button>
          <button
            hlmAlertDialogAction
            variant="destructive"
            data-testid="telegram-disconnect-confirm"
            [disabled]="saving() !== null"
            (click)="disconnect()"
          >
            Disconnect
          </button>
        </hlm-alert-dialog-footer>
      </hlm-alert-dialog-content>
    </hlm-alert-dialog>
  `,
})
export class NotificationSettingsSection {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  protected readonly data = inject(SettingsData);

  protected readonly companyId = computed(() => this.current.id() ?? '');
  protected readonly loading = computed(
    () => this.data.notifications.isLoading() && !this.data.notifications.hasValue(),
  );
  protected readonly saved = computed(() =>
    this.data.notifications.hasValue() ? this.data.notifications.value() : undefined,
  );
  protected readonly on = linkedSignal<Record<Switched, boolean>>(() => {
    const saved = this.saved();
    return {
      EMAIL: saved?.email.enabled ?? false,
      PUSH: saved?.push.enabled ?? false,
      SLACK: saved?.slack.enabled ?? false,
      TEAMS: saved?.teams.enabled ?? false,
    };
  });
  protected readonly chats = computed(() => {
    const saved = this.saved();
    if (!saved) return [];
    const chat = (channel: 'SLACK' | 'TEAMS', settings: ChatNotificationSettings) => ({
      channel,
      id: channel.toLowerCase(),
      name: SWITCHES[channel].name,
      settings,
    });
    return [chat('SLACK', saved.slack), chat('TEAMS', saved.teams)];
  });

  protected readonly token = signal('');
  protected readonly tokenInvalid = signal(false);
  /** Whether the token's field stands in place of the bot, to give the bot a new one. */
  protected readonly replacing = signal(false);
  protected readonly confirming = signal(false);
  protected readonly saving = signal<NotificationChannel | null>(null);
  protected readonly error = signal<string | null>(null);

  protected membersText(count: number): string {
    return count === 0 ? 'No member uses it yet.' : `Used by ${plural(count, 'member')}.`;
  }

  protected agentsText(count: number): string {
    return count === 1 ? 'One agent may notify people.' : `${count} agents may notify people.`;
  }

  protected async toggle(channel: Switched, on: boolean): Promise<void> {
    const { name, field } = SWITCHES[channel];
    const show = (value: boolean) => this.on.update((shown) => ({ ...shown, [channel]: value }));
    show(on);
    const done = await this.save(channel, (companyId) =>
      this.api.invoke(putNotificationSettings, { companyId, body: { [field]: on } }),
    );
    if (done) this.notify.success(`${name} notifications ${on ? 'on' : 'off'}`);
    else show(!on);
  }

  protected async connect(event: Event): Promise<void> {
    event.preventDefault();
    const token = this.token().trim();
    this.tokenInvalid.set(!TOKEN.test(token));
    if (this.tokenInvalid()) return;
    const done = await this.save('TELEGRAM', (companyId) =>
      this.api.invoke(connectTelegramBot, { companyId, body: { token } }),
    );
    if (!done) return;
    this.cancelReplace();
    this.notify.success(
      'Telegram connected',
      `Members start @${this.saved()?.telegram.botUsername} from their Notifications page.`,
    );
  }

  protected cancelReplace(): void {
    this.token.set('');
    this.tokenInvalid.set(false);
    this.replacing.set(false);
  }

  protected async disconnect(): Promise<void> {
    const done = await this.save('TELEGRAM', async (companyId) => {
      await this.api.invoke(disconnectTelegramBot, { companyId });
      return this.api.invoke(getNotificationSettings, { companyId });
    });
    this.confirming.set(false);
    if (done) this.notify.success('Telegram disconnected');
  }

  /** Runs one change, keeps what it answered, and says why it failed. */
  private async save(
    channel: NotificationChannel,
    change: (companyId: string) => Promise<NotificationSettings>,
  ): Promise<boolean> {
    const companyId = this.current.id();
    if (!companyId || this.saving()) return false;
    this.saving.set(channel);
    this.error.set(null);
    try {
      this.data.notifications.set(await change(companyId));
      return true;
    } catch (error) {
      this.error.set(
        problemMessage(error, {
          GATEWAY_UNREACHABLE: 'Telegram did not answer. Try again in a minute.',
        }),
      );
      return false;
    } finally {
      this.saving.set(null);
    }
  }
}
