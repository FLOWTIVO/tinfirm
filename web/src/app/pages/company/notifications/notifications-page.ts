import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideExternalLink, lucideTrash2 } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { Api } from '../../../api/generated/api';
import {
  deleteMyPushDevice,
  disconnectMyTelegram,
  getMyNotifications,
  putMyEmailNotifications,
  putMySlackNotifications,
  putMyTeamsNotifications,
  startMyTelegramLink,
  testMyNotifications,
} from '../../../api/generated/functions';
import type {
  MyChatNotifications,
  MyNotifications,
  NotificationChannel,
  PushDevice,
  TelegramLink,
} from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import {
  BrowserPush,
  PushNotAllowed,
  type PushSupport,
  PushUnavailable,
} from '../../../core/browser-push';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { managesCompany } from '../../../core/permissions';
import { pollWhileVisible } from '../../../core/polling';
import { Session } from '../../../core/session';
import { ErrorState } from '../../../shared/error-state';
import { PageHeader } from '../../../shared/page-header';
import { formatClock, Time } from '../../../shared/time';
import { SettingRow } from '../settings/setting-row';

/** How often the page asks whether Telegram's Start was pressed, while a link waits. */
const LINK_POLL_MS = 3_000;

/** Why push cannot be switched on in this browser, and what helps; empty while it can. */
export const PUSH_HELP: Record<PushSupport, string> = {
  ready: '',
  blocked:
    'This browser blocks notifications from this site. Allow them in the site’s settings, beside the address, then load this page again.',
  'home-screen':
    'On an iPhone or iPad, add Tinfirm to the Home Screen first: tap Share, then Add to Home Screen. Open Tinfirm from there, then come back to this page.',
  insecure: 'Browsers take push notifications only from a site with HTTPS, which this one lacks.',
  unsupported: 'This browser has no push notifications. Use another one, or its newest version.',
};

/** The channels a member switches on or off as a whole, and what saves each. */
type Switched = Exclude<NotificationChannel, 'PUSH' | 'TELEGRAM'>;

const SAVES = {
  EMAIL: putMyEmailNotifications,
  SLACK: putMySlackNotifications,
  TEAMS: putMyTeamsNotifications,
} as const;

/** "email, push and Telegram": the channels the company has not switched on; empty for none. */
export function offChannels(settings: MyNotifications): string {
  const off = [
    settings.email.offered ? null : 'email',
    settings.push.offered ? null : 'push notifications',
    settings.slack.offered ? null : 'Slack',
    settings.teams.offered ? null : 'Teams',
    settings.telegram.offered ? null : 'Telegram',
  ].filter((name) => name !== null);
  return off.length > 1 ? `${off.slice(0, -1).join(', ')} and ${off.at(-1)}` : (off[0] ?? '');
}

/**
 * The reader's notifications in the company, `/c/:companyId/notifications` (ADR-0133): the channels
 * on which its agents may tell them something outside Tinfirm. Every message is in their inbox
 * whatever is set here. Email goes to their account's address; push to each browser they switch it
 * on in, this one by its switch, the others listed to be removed; Slack and Teams to the user they
 * linked under Accounts; Telegram once they press Start in the company's bot, which a link of one
 * use opens. A channel the company has not switched on is
 * only named, with the way there for who may.
 */
@Component({
  selector: 'app-notifications-page',
  imports: [
    RouterLink,
    NgIcon,
    HlmButton,
    HlmSkeleton,
    HlmSpinner,
    HlmSwitchImports,
    ErrorState,
    PageHeader,
    SettingRow,
    Time,
  ],
  providers: [provideIcons({ lucideExternalLink, lucideTrash2 })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex max-w-3xl flex-col gap-6' },
  template: `
    <app-page-header
      title="Notifications"
      description="Where agents may reach you outside Tinfirm. They write to you only about your own conversations and the triggers you look after."
    />
    @if (settings.isLoading() && !settings.hasValue()) {
      <hlm-skeleton class="h-72 w-full rounded-xl" aria-busy="true" />
    } @else if (settings.error()) {
      <app-error-state
        [error]="settings.error()"
        heading="Couldn’t load your notifications"
        (retry)="settings.reload()"
      />
    } @else if (settings.value(); as s) {
      <section
        class="bg-card rounded-xl border [&>app-setting-row:first-child]:border-t-0"
        aria-label="Your channels"
        data-testid="my-notifications"
      >
        <app-setting-row rowId="notify-inbox" kind="switch" label="Inbox">
          <span help>Every message, for 30 days.</span>
          <span class="text-muted-foreground text-[0.8125rem] font-semibold whitespace-nowrap"
            >Always on</span
          >
        </app-setting-row>

        @if (s.email.offered) {
          <app-setting-row rowId="notify-email" kind="switch" label="Email">
            <span help
              >To {{ s.email.address }}, your account’s address.
              @if (s.email.enabled) {
                <button
                  type="button"
                  data-testid="test-email"
                  [class]="linkClass"
                  [disabled]="testing() !== null"
                  (click)="test('EMAIL')"
                >
                  Send a test
                </button>
              }
              @if (tested()?.channel === 'EMAIL') {
                <span class="block" role="status" data-testid="tested">{{ tested()!.text }}</span>
              }
            </span>
            <span class="text-muted-foreground text-[0.8125rem] font-semibold" aria-hidden="true">{{
              on().EMAIL ? 'On' : 'Off'
            }}</span>
            <hlm-switch
              inputId="notify-email"
              aria-label="Notify me by email"
              aria-describedby="notify-email-help"
              [checked]="on().EMAIL"
              [disabled]="saving() !== null"
              (checkedChange)="setOn('EMAIL', $event)"
            />
          </app-setting-row>
        }

        @if (s.push.offered) {
          <app-setting-row rowId="notify-push" kind="switch" label="This browser">
            <span help>
              @if (thisDevice()) {
                Messages show on this device, also while Tinfirm is closed. Signing out ends it.
                <button
                  type="button"
                  data-testid="test-push"
                  [class]="linkClass"
                  [disabled]="testing() !== null"
                  (click)="test('PUSH')"
                >
                  Send a test
                </button>
              } @else if (pushHelp()) {
                <span data-testid="push-help">{{ pushHelp() }}</span>
              } @else {
                Messages show on this device, also while Tinfirm is closed. Your browser asks you to
                allow it.
              }
              @if (tested()?.channel === 'PUSH') {
                <span class="block" role="status" data-testid="tested">{{ tested()!.text }}</span>
              }
            </span>
            @if (saving() === 'PUSH') {
              <hlm-spinner aria-hidden="true" />
            }
            <span class="text-muted-foreground text-[0.8125rem] font-semibold" aria-hidden="true">{{
              pushOn() ? 'On' : 'Off'
            }}</span>
            <hlm-switch
              inputId="notify-push"
              aria-label="Notify me on this browser"
              aria-describedby="notify-push-help"
              [checked]="pushOn()"
              [disabled]="saving() !== null || (!thisDevice() && support() !== 'ready')"
              (checkedChange)="setPush($event)"
            />
          </app-setting-row>
          @if (otherDevices().length > 0) {
            <div class="border-t px-4 py-3 sm:px-5" data-testid="other-devices">
              <h2 class="text-[0.8125rem] font-semibold" id="other-devices-title">
                Your other browsers
              </h2>
              <ul class="mt-1 flex flex-col" aria-labelledby="other-devices-title">
                @for (device of otherDevices(); track device.id) {
                  <li class="flex min-h-10 items-center gap-2 text-sm">
                    <span class="min-w-0 flex-1 truncate"
                      >{{ device.label }}
                      <span class="text-muted-foreground text-xs"
                        >since <app-time [value]="device.createdAt" /></span
                    ></span>
                    <button
                      hlmBtn
                      variant="ghost"
                      size="icon-sm"
                      type="button"
                      class="text-muted-foreground max-md:size-11"
                      [title]="'Stop on ' + device.label"
                      [attr.aria-label]="'Stop notifications on ' + device.label"
                      [disabled]="saving() !== null"
                      (click)="removeDevice(device)"
                    >
                      <ng-icon name="lucideTrash2" aria-hidden="true" />
                    </button>
                  </li>
                }
              </ul>
            </div>
          }
        }

        @for (chat of chats(); track chat.channel) {
          <app-setting-row [rowId]="'notify-' + chat.id" kind="switch" [label]="chat.name">
            <span help>
              @if (chat.mine.linked) {
                To
                <b
                  class="text-foreground font-semibold"
                  [attr.data-testid]="chat.id + '-account'"
                  >{{ chat.mine.account ?? 'your linked user' }}</b
                >
                in {{ chat.mine.chat }}, in your direct messages with the Tinfirm bot.
                {{ chat.name }} can read them.
                @if (chat.mine.enabled) {
                  <button
                    type="button"
                    [attr.data-testid]="'test-' + chat.id"
                    [class]="linkClass"
                    [disabled]="testing() !== null"
                    (click)="test(chat.channel)"
                  >
                    Send a test
                  </button>
                }
              } @else {
                <span [attr.data-testid]="chat.id + '-unlinked'"
                  >Link your {{ chat.name }} user first: send the Tinfirm bot a direct message in
                  {{ chat.name }}, and confirm the link it answers with.</span
                >
              }
              @if (tested()?.channel === chat.channel) {
                <span class="block" role="status" data-testid="tested">{{ tested()!.text }}</span>
              }
            </span>
            @if (chat.mine.linked) {
              <span
                class="text-muted-foreground text-[0.8125rem] font-semibold"
                aria-hidden="true"
                >{{ on()[chat.channel] ? 'On' : 'Off' }}</span
              >
              <hlm-switch
                [inputId]="'notify-' + chat.id"
                [aria-label]="'Notify me by ' + chat.name"
                [aria-describedby]="'notify-' + chat.id + '-help'"
                [checked]="on()[chat.channel]"
                [disabled]="saving() !== null"
                (checkedChange)="setOn(chat.channel, $event)"
              />
            } @else {
              <a
                hlmBtn
                variant="outline"
                size="sm"
                class="max-md:h-11"
                [attr.data-testid]="'link-' + chat.id"
                [attr.aria-describedby]="'notify-' + chat.id + '-help'"
                [routerLink]="['/c', current.id(), 'accounts']"
                >Your accounts</a
              >
            }
          </app-setting-row>
        }

        @if (s.telegram.offered) {
          <app-setting-row rowId="notify-telegram" kind="switch" label="Telegram">
            <span help>
              @if (link(); as open) {
                <span data-testid="telegram-link-help"
                  >Open the bot and press <b class="text-foreground font-semibold">Start</b> there.
                  The link works once, until {{ clock(open.expiresAt) }}. Keep it to yourself:
                  whoever opens it gets your messages.</span
                >
                @if (s.telegram.linkProblem; as problem) {
                  <span class="text-destructive block" role="alert">{{ problem }}</span>
                }
              } @else if (s.telegram.connected) {
                @if (s.telegram.problem; as problem) {
                  <span class="text-destructive" data-testid="telegram-problem">{{ problem }}</span>
                } @else {
                  Messages come from &#64;{{ s.telegram.botUsername }} to
                  <b class="text-foreground font-semibold" data-testid="telegram-account">{{
                    s.telegram.account
                  }}</b>. Telegram can read them.
                  <button
                    type="button"
                    data-testid="test-telegram"
                    [class]="linkClass"
                    [disabled]="testing() !== null"
                    (click)="test('TELEGRAM')"
                  >
                    Send a test
                  </button>
                }
              } @else {
                Messages come from your company’s bot, &#64;{{ s.telegram.botUsername }}. Telegram
                can read them.
              }
              @if (tested()?.channel === 'TELEGRAM') {
                <span class="block" role="status" data-testid="tested">{{ tested()!.text }}</span>
              }
            </span>
            @if (link(); as open) {
              <a
                hlmBtn
                size="sm"
                class="max-md:h-11"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="telegram-open"
                [href]="open.url"
              >
                Open Telegram
                <ng-icon name="lucideExternalLink" aria-hidden="true" />
                <span class="sr-only">(opens in a new tab)</span>
              </a>
            } @else if (s.telegram.connected && !s.telegram.problem) {
              <button
                hlmBtn
                variant="outline"
                size="sm"
                type="button"
                class="max-md:h-11"
                data-testid="telegram-disconnect"
                [disabled]="saving() !== null"
                (click)="disconnectTelegram()"
              >
                Disconnect
              </button>
            } @else {
              <button
                hlmBtn
                variant="outline"
                size="sm"
                type="button"
                class="max-md:h-11"
                data-testid="telegram-connect"
                [disabled]="saving() !== null"
                (click)="connectTelegram()"
              >
                @if (saving() === 'TELEGRAM') {
                  <hlm-spinner aria-hidden="true" />
                }
                {{ s.telegram.connected ? 'Connect again' : 'Connect' }}
              </button>
            }
          </app-setting-row>
        }
      </section>
      @if (error(); as message) {
        <p class="text-destructive px-1 text-sm" role="alert" data-testid="notifications-error">
          {{ message }}
        </p>
      }
      @if (off(); as names) {
        <p class="text-muted-foreground px-1 text-sm text-pretty" data-testid="channels-off">
          Your company has not switched on {{ names }}.
          @if (manages()) {
            <a
              class="text-primary font-semibold underline underline-offset-4"
              [routerLink]="['/c', current.id(), 'settings', 'notifications']"
              >Choose the company’s channels</a
            >
          } @else {
            An owner or an admin can.
          }
        </p>
      }
      <p class="text-muted-foreground px-1 text-sm text-pretty">
        An agent writes to you only while whoever edits it allows that. When a conversation holds
        confidential data, the message outside Tinfirm says only that something waits for you here.
      </p>
    }
  `,
})
export class NotificationsPage {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly session = inject(Session);
  private readonly push = inject(BrowserPush);
  protected readonly current = inject(CurrentCompany);

  protected readonly linkClass =
    'text-primary focus-visible:ring-ring/50 rounded-sm font-semibold underline-offset-2 outline-none hover:underline focus-visible:ring-3 disabled:opacity-50';
  protected readonly clock = (iso: string) => formatClock(new Date(iso));

  protected readonly settings = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getMyNotifications, { companyId }),
  });
  /** This browser as the server names it, while it holds a subscription of the company. */
  private readonly here = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.push.here(companyId),
  });

  protected readonly manages = computed(() => managesCompany(this.current.access()));
  private readonly loaded = computed(() =>
    this.settings.hasValue() ? this.settings.value() : undefined,
  );
  protected readonly off = computed(() => {
    const settings = this.loaded();
    return settings ? offChannels(settings) : '';
  });

  /** What waits for the server; the page changes one thing at a time. */
  protected readonly saving = signal<NotificationChannel | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly testing = signal<NotificationChannel | null>(null);
  protected readonly tested = signal<{ channel: NotificationChannel; text: string } | null>(null);

  protected readonly support = signal(this.push.support());
  /** Why this browser gave no subscription, after the person asked for one. */
  private readonly refused = signal<string | null>(null);
  protected readonly pushHelp = computed(() => this.refused() ?? PUSH_HELP[this.support()]);
  protected readonly thisDevice = computed(() => {
    const hash = this.here.hasValue() ? this.here.value() : null;
    return this.loaded()?.push.devices.find((device) => device.endpointHash === hash) ?? null;
  });
  protected readonly otherDevices = computed(() =>
    (this.loaded()?.push.devices ?? []).filter((device) => device.id !== this.thisDevice()?.id),
  );
  protected readonly on = linkedSignal<Record<Switched, boolean>>(() => {
    const settings = this.loaded();
    return {
      EMAIL: settings?.email.enabled ?? false,
      SLACK: settings?.slack.enabled ?? false,
      TEAMS: settings?.teams.enabled ?? false,
    };
  });
  /** The chats the company sends notifications by. */
  protected readonly chats = computed(() => {
    const settings = this.loaded();
    if (!settings) return [];
    const chat = (channel: 'SLACK' | 'TEAMS', name: string, mine: MyChatNotifications) => ({
      channel,
      id: channel.toLowerCase(),
      name,
      mine,
    });
    return [chat('SLACK', 'Slack', settings.slack), chat('TEAMS', 'Teams', settings.teams)].filter(
      ({ mine }) => mine.offered,
    );
  });
  protected readonly pushOn = linkedSignal(() => this.thisDevice() !== null);

  /** The link that connects Telegram, while it waits to be opened. */
  protected readonly link = signal<TelegramLink | null>(null);

  constructor() {
    pollWhileVisible(() => void this.checkLink(), LINK_POLL_MS);
  }

  protected async setOn(channel: Switched, enabled: boolean): Promise<void> {
    const show = (value: boolean) => this.on.update((shown) => ({ ...shown, [channel]: value }));
    show(enabled);
    const done = await this.save(channel, async (companyId) => {
      this.settings.set(await this.api.invoke(SAVES[channel], { companyId, body: { enabled } }));
    });
    if (!done) show(!enabled);
  }

  protected async setPush(on: boolean): Promise<void> {
    const userId = this.session.user()?.id;
    const key = this.loaded()?.push.publicKey;
    const device = this.thisDevice();
    this.pushOn.set(on);
    this.refused.set(null);
    const done = await this.save('PUSH', async (companyId) => {
      if (on) {
        if (!userId || !key) throw new PushUnavailable('The company has no push key.');
        this.settings.set(await this.push.switchOn(companyId, userId, key));
        this.here.set(await this.push.here(companyId));
      } else {
        // The server's half first: without it nothing arrives, whatever the browser answers.
        if (device) await this.api.invoke(deleteMyPushDevice, { companyId, deviceId: device.id });
        await this.push.switchOff(companyId);
        this.here.set(null);
        if (device) this.forget(device);
      }
    });
    if (!done) this.pushOn.set(!on);
  }

  protected async removeDevice(device: PushDevice): Promise<void> {
    await this.save('PUSH', async (companyId) => {
      await this.api.invoke(deleteMyPushDevice, { companyId, deviceId: device.id });
      this.forget(device);
      this.notify.success(`Stopped on ${device.label}`);
    });
  }

  protected async connectTelegram(): Promise<void> {
    await this.save('TELEGRAM', async (companyId) => {
      this.link.set(await this.api.invoke(startMyTelegramLink, { companyId }));
    });
  }

  protected async disconnectTelegram(): Promise<void> {
    await this.save('TELEGRAM', async (companyId) => {
      await this.api.invoke(disconnectMyTelegram, { companyId });
      this.settings.set(await this.api.invoke(getMyNotifications, { companyId }));
      this.notify.success('Telegram disconnected');
    });
  }

  protected async test(channel: NotificationChannel): Promise<void> {
    const companyId = this.current.id();
    if (!companyId || this.testing()) return;
    this.testing.set(channel);
    this.tested.set(null);
    let text: string;
    try {
      const result = await this.api.invoke(testMyNotifications, { companyId, body: { channel } });
      text = result.delivered
        ? 'Sent. It arrives in a moment.'
        : `Not sent. ${result.problem ?? 'The channel did not take it.'}`;
    } catch (error) {
      text = `Not sent. ${problemMessage(error)}`;
    }
    this.tested.set({ channel, text });
    this.testing.set(null);
  }

  /** While a link waits: whether Start was pressed, or its time ran out. */
  private async checkLink(): Promise<void> {
    const open = this.link();
    const companyId = this.current.id();
    if (!open || !companyId) return;
    let next: MyNotifications;
    try {
      next = await this.api.invoke(getMyNotifications, { companyId });
    } catch {
      return; // Asked again at the next tick.
    }
    if (this.link() !== open) return;
    this.settings.set(next);
    if (next.telegram.linkExpiresAt) return;
    this.link.set(null);
    if (next.telegram.connected && !next.telegram.problem) {
      this.notify.success('Telegram connected', `Messages go to ${next.telegram.account}.`);
    } else {
      this.error.set('The link ran out before Start was pressed. Connect again for a new one.');
    }
  }

  private forget(device: PushDevice): void {
    this.settings.update(
      (s) =>
        s && {
          ...s,
          push: { ...s.push, devices: s.push.devices.filter((d) => d.id !== device.id) },
        },
    );
  }

  /** Runs one change, says why it failed, and answers whether it was made. */
  private async save(
    channel: NotificationChannel,
    change: (companyId: string) => Promise<void>,
  ): Promise<boolean> {
    const companyId = this.current.id();
    if (!companyId || this.saving()) return false;
    this.saving.set(channel);
    this.error.set(null);
    this.tested.set(null);
    try {
      await change(companyId);
      return true;
    } catch (error) {
      if (error instanceof PushNotAllowed) {
        this.support.set(this.push.support());
        if (this.support() === 'ready') this.refused.set('The browser was not allowed to notify.');
      } else if (error instanceof PushUnavailable) {
        this.refused.set(
          'This browser could not reach its push service. Some browsers, such as Brave, keep push off until you allow it in their settings.',
        );
      } else {
        this.error.set(problemMessage(error));
      }
      return false;
    } finally {
      this.saving.set(null);
    }
  }
}
