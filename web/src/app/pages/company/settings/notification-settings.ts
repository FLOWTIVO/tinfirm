import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import { lucideCircleQuestionMark } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { Api } from '../../../api/generated/api';
import { putNotificationSettings } from '../../../api/generated/functions';
import type {
  NotificationChannel,
  NotificationSettings,
  NotificationSettingsRequest,
} from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ROWS } from '../../../shared/place/rows';
import { SwitchRow } from '../../../shared/place/switch-row';
import { THING } from '../../../shared/place/thing-page';
import { Time } from '../../../shared/time';
import { UnfoldRow } from '../../../shared/unfold-row';
import { SettingsData } from './settings-data';
import { TelegramPanel } from './telegram-panel';

/** The channels with a switch; Telegram is on while its bot is connected. */
type Switched = Exclude<NotificationChannel, 'TELEGRAM'>;

interface ChannelRow {
  readonly channel: Switched;
  readonly id: string;
  readonly name: string;
  readonly label: string;
  /** Who has it on, or why it cannot be turned on. */
  readonly note: string;
  readonly failure: { readonly at: string; readonly reason: string } | null;
  /** It cannot be turned on now; one that is on can still be turned off. */
  readonly off: boolean;
}

const FIELDS: Record<Switched, { name: string; field: keyof NotificationSettingsRequest }> = {
  EMAIL: { name: 'Email', field: 'emailEnabled' },
  PUSH: { name: 'Push', field: 'pushEnabled' },
  SLACK: { name: 'Slack', field: 'slackEnabled' },
  TEAMS: { name: 'Teams', field: 'teamsEnabled' },
};

/** "5 members have it on". */
export function membersText(count: number): string {
  if (count === 0) return 'No member has it on yet';
  return count === 1 ? '1 member has it on' : `${count} members have it on`;
}

/** What each channel's row says. */
export function channelRows(settings: NotificationSettings): ChannelRow[] {
  const { email, push } = settings;
  const chat = (channel: 'SLACK' | 'TEAMS'): ChannelRow => {
    const of = channel === 'SLACK' ? settings.slack : settings.teams;
    const name = FIELDS[channel].name;
    return {
      channel,
      id: channel.toLowerCase(),
      name,
      label: `Send notifications by ${name}`,
      note: of.chats.length > 0 ? membersText(of.members) : `Connect ${name} under Systems first`,
      failure: of.lastFailure ?? null,
      off: of.chats.length === 0,
    };
  };
  return [
    {
      channel: 'EMAIL',
      id: 'email',
      name: 'Email',
      label: 'Send notifications by email',
      note: email.configured ? membersText(email.members) : 'This Tinfirm has no mail server',
      failure: email.lastFailure ?? null,
      off: !email.configured,
    },
    {
      channel: 'PUSH',
      id: 'push',
      name: 'Browser and phone push',
      label: 'Send push notifications',
      note: membersText(push.members),
      failure: push.lastFailure ?? null,
      off: false,
    },
    chat('SLACK'),
    chat('TEAMS'),
  ];
}

/**
 * Settings › Notifications (ADR-0133): the channels that carry what agents tell people out of
 * Tinfirm. Email goes through the deployment's mail server, push through the browsers' own push
 * services, Slack and Teams through the Tinfirm bot of the company's system of that kind, Telegram
 * through a bot of the company's. Each member then has every channel on or off for themselves; the
 * inbox shows every message anyway. A switch saves at once.
 */
@Component({
  selector: 'app-notification-settings',
  imports: [
    ErrorAlert,
    ErrorState,
    HlmButton,
    ListSkeleton,
    ROWS,
    RouterLink,
    SwitchRow,
    TelegramPanel,
    THING,
    Time,
    UnfoldRow,
  ],
  providers: [provideIcons({ lucideCircleQuestionMark })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      heading="Notifications"
      backLabel="settings"
      leaves="none"
      [back]="data.home()"
      [beside]="data.at.beside()"
    >
      <span thingState class="truncate" data-testid="notifying-agents">{{ agents() }}</span>
      <div class="flex max-w-2xl flex-col md:gap-4 md:p-5" data-testid="notification-settings">
        @if (loading()) {
          <app-list-skeleton [rows]="5" />
        } @else if (data.notifications.error()) {
          <app-error-state
            class="block max-md:p-4"
            heading="Couldn’t load the notification settings"
            [error]="data.notifications.error()"
            (retry)="data.notifications.reload()"
          />
        } @else if (saved(); as s) {
          @if (error(); as message) {
            <div class="max-md:p-4">
              <app-error-alert testId="notification-settings-error" [message]="message" />
            </div>
          }
          <app-sheet>
            <app-row-group heading="Beyond the inbox">
              @for (row of rows(); track row.channel) {
                <li>
                  <app-switch-row
                    [inputId]="row.id + '-channel'"
                    [name]="row.name"
                    [label]="row.label"
                    [note]="row.note"
                    [on]="on()[row.channel]"
                    [disabled]="saving() || (row.off && !on()[row.channel])"
                    (turned)="toggle(row.channel, $event)"
                  >
                    @if (row.failure; as failure) {
                      <span switchNote [attr.data-testid]="row.id + '-failure'">
                        <app-state tone="fail">Last message failed</app-state>&ngsp;<app-time
                          [value]="failure.at"
                        />: {{ failure.reason }} ·
                      </span>
                    }
                  </app-switch-row>
                </li>
              }
              <li>
                @if (s.telegram.connected) {
                  <button
                    app-setting
                    type="button"
                    name="Telegram"
                    aria-haspopup="dialog"
                    data-testid="telegram"
                    (click)="telegram.set(true)"
                  >
                    <span settingValue>
                      @if (s.telegram.lastFailure) {
                        <app-state tone="fail">Last message failed</app-state> ·
                      }
                      &#64;{{ s.telegram.botUsername }} · {{ members(s.telegram.members) }}
                    </span>
                  </button>
                } @else {
                  <div app-setting name="Telegram" value="Not connected" [opens]="false">
                    <button
                      settingEnd
                      hlmBtn
                      variant="outline"
                      size="sm"
                      type="button"
                      class="max-md:h-10"
                      aria-label="Connect Telegram"
                      aria-haspopup="dialog"
                      data-testid="telegram"
                      (click)="telegram.set(true)"
                    >
                      Connect
                    </button>
                  </div>
                }
              </li>
            </app-row-group>
          </app-sheet>
          <app-sheet class="max-md:border-t">
            <app-unfold-row
              icon="lucideCircleQuestionMark"
              heading="Who carries each message"
              class="border-t-0"
              summary="A message leaves with its text only for standard data"
            >
              <p>
                Above the level Standard, a message says only that something waits, with a link.
                Each member picks their own channels in
                <a [class]="link" [routerLink]="['/c', companyId(), 'notifications']"
                  >their notifications</a
                >.
              </p>
              <p data-testid="email-how">
                @if (s.email.configured) {
                  Email goes from {{ s.email.from }} to each member’s own address, until they switch
                  it off.
                } @else {
                  For email, whoever runs this Tinfirm sets
                  <code class="font-mono text-xs">TINFIRM_MAIL_HOST</code>.
                  <a
                    href="https://docs.tinfirm.com/admin-guide/notifications/"
                    target="_blank"
                    rel="noopener noreferrer"
                    [class]="link"
                    >The guide says how</a
                  >.
                }
              </p>
              <p>
                Push goes through the browser’s maker (Google, Apple, Mozilla or Microsoft),
                encrypted so that it cannot read it.
              </p>
              @for (chat of chats(); track chat.name) {
                <p [attr.data-testid]="chat.name.toLowerCase() + '-how'">
                  @if (chat.systems.length > 0) {
                    {{ chat.name }} goes through the Tinfirm bot of {{ chat.systems.join(', ') }},
                    to members who linked their {{ chat.name }} user. {{ chat.name }} can read these
                    messages.
                  } @else {
                    {{ chat.name }} needs a system with a working Tinfirm bot: add one, or resume
                    it, under
                    <a [class]="link" [routerLink]="['/c', companyId(), 'systems']">Systems</a>.
                  }
                </p>
              }
              <p>
                Telegram goes through a bot of your own, to members who start it. Telegram can read
                these messages.
              </p>
            </app-unfold-row>
          </app-sheet>
          @if (s.agents === 0) {
            <p
              class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] max-md:border-t max-md:px-4 max-md:py-3"
            >
              No agent may tell people anything yet: allow it on
              <a [class]="link" [routerLink]="['/c', companyId(), 'agents']">an agent’s page</a>,
              under Notifications.
            </p>
          }
        }
      </div>
    </app-thing-page>

    @if (saved(); as s) {
      <app-telegram-panel
        [open]="telegram()"
        [settings]="s"
        (changed)="data.notifications.set($event)"
        (closed)="telegram.set(false)"
      />
    }
  `,
})
export class NotificationSettingsSection {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  protected readonly data = inject(SettingsData);

  protected readonly link = 'text-primary font-semibold underline-offset-4 hover:underline';
  protected readonly members = membersText;
  protected readonly companyId = computed(() => this.current.id() ?? '');
  protected readonly loading = computed(
    () => this.data.notifications.isLoading() && !this.data.notifications.hasValue(),
  );
  protected readonly saved = computed(() =>
    this.data.notifications.hasValue() ? this.data.notifications.value() : undefined,
  );
  protected readonly agents = computed(() => {
    const count = this.saved()?.agents;
    if (count === undefined) return 'What agents tell people';
    if (count === 0) return 'No agent may tell people anything yet';
    return count === 1
      ? '1 agent may tell people something'
      : `${count} agents may tell people something`;
  });
  protected readonly rows = computed(() => {
    const saved = this.saved();
    return saved ? channelRows(saved) : [];
  });
  protected readonly chats = computed(() => {
    const saved = this.saved();
    return saved
      ? [
          { name: 'Slack', systems: saved.slack.chats },
          { name: 'Teams', systems: saved.teams.chats },
        ]
      : [];
  });
  protected readonly on = linkedSignal<Record<Switched, boolean>>(() => {
    const saved = this.saved();
    return {
      EMAIL: saved?.email.enabled ?? false,
      PUSH: saved?.push.enabled ?? false,
      SLACK: saved?.slack.enabled ?? false,
      TEAMS: saved?.teams.enabled ?? false,
    };
  });

  protected readonly telegram = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async toggle(channel: Switched, on: boolean): Promise<void> {
    const companyId = this.current.id();
    if (!companyId || this.saving()) return;
    const { name, field } = FIELDS[channel];
    const show = (value: boolean) => this.on.update((shown) => ({ ...shown, [channel]: value }));
    show(on);
    this.saving.set(true);
    this.error.set(null);
    try {
      this.data.notifications.set(
        await this.api.invoke(putNotificationSettings, { companyId, body: { [field]: on } }),
      );
      this.notify.success(`${name} notifications ${on ? 'on' : 'off'}`);
    } catch (error) {
      show(!on);
      this.error.set(problemMessage(error));
    } finally {
      this.saving.set(false);
    }
  }
}
