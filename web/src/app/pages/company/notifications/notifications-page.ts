import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  linkedSignal,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBellRing,
  lucideExternalLink,
  lucideInbox,
  lucideMail,
  lucideMessagesSquare,
  lucideMonitor,
  lucideSend,
  lucideSmartphone,
} from '@ng-icons/lucide';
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
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { managesCompany } from '../../../core/permissions';
import { pollWhileVisible } from '../../../core/polling';
import { Session } from '../../../core/session';
import { ErrorState } from '../../../shared/error-state';
import { PANEL } from '../../../shared/place/panel';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import { formatClock, formatDay } from '../../../shared/time';
import { capitalised, joinWords } from '../../../shared/words';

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

/** "Email, push notifications and Telegram": what the company has not switched on; empty for none. */
export function offChannels(settings: MyNotifications): string {
  const off = [
    settings.email.offered ? null : 'email',
    settings.push.offered ? null : 'push notifications',
    settings.slack.offered ? null : 'Slack',
    settings.teams.offered ? null : 'Teams',
    settings.telegram.offered ? null : 'Telegram',
  ].filter((name) => name !== null);
  if (off.length === 0) return '';
  const many = off.length > 1 || !settings.push.offered;
  return `${capitalised(joinWords(off))} ${many ? 'are' : 'is'}`;
}

/** What a test message came to, for each channel it was sent on. */
interface Tested {
  readonly name: string;
  /** Why the channel did not take it. */
  readonly problem?: string;
}

/**
 * Where agents reach the reader, `/c/:companyId/notifications` (ADR-0133): a line for each channel
 * outside Tinfirm with its switch. Every message is in their inbox whatever is set here. Email goes
 * to their account's address; push to each browser they switch it on in, this one by its switch, the
 * others listed to be removed; Slack and Teams to the user they linked under Accounts; Telegram once
 * they press Start in the company's bot, which a link of one use opens. A channel the company has
 * not switched on is only named, with the way there for who may.
 */
@Component({
  selector: 'app-notifications-page',
  imports: [
    ErrorState,
    HlmButton,
    HlmSkeleton,
    HlmSpinner,
    HlmSwitchImports,
    NgIcon,
    PANEL,
    PlacePage,
    ROWS,
    RouterLink,
  ],
  providers: [
    provideIcons({
      lucideBellRing,
      lucideExternalLink,
      lucideInbox,
      lucideMail,
      lucideMessagesSquare,
      lucideMonitor,
      lucideSend,
      lucideSmartphone,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    <app-place-page id="you" [ground]="true">
      @if (settings.isLoading() && !settings.hasValue()) {
        <hlm-skeleton class="h-80 w-full rounded-[14px] md:max-w-[760px]" aria-busy="true" />
      } @else if (settings.error()) {
        <app-error-state
          [error]="settings.error()"
          heading="Couldn’t load your notifications"
          (retry)="settings.reload()"
        />
      } @else if (settings.value(); as s) {
        <div class="flex flex-col gap-5 md:max-w-[760px]">
          <section class="flex flex-col gap-2" aria-labelledby="channels-title">
            <h2 id="channels-title" [class]="sectionTitle">Agents reach you here</h2>
            <app-sheet card data-testid="my-notifications">
              <app-row-group label="Your channels">
                <li>
                  <div
                    app-setting
                    wrap
                    class="min-h-16"
                    name="Inbox"
                    value="Always, and kept for 30 days"
                    [opens]="false"
                  >
                    <app-tile settingLead icon="lucideInbox" />
                  </div>
                </li>

                @if (s.push.offered) {
                  <li>
                    <div
                      app-setting
                      wrap
                      class="min-h-16"
                      [name]="phone() ? 'This phone' : 'This browser'"
                      [opens]="false"
                    >
                      <app-tile
                        settingLead
                        [icon]="phone() ? 'lucideSmartphone' : 'lucideMonitor'"
                      />
                      <span settingValue id="notify-push-help">
                        @if (!thisDevice() && pushHelp()) {
                          <span data-testid="push-help">{{ pushHelp() }}</span>
                        } @else {
                          A notification, also when Tinfirm is closed.
                          {{
                            thisDevice()
                              ? 'Logging out ends it.'
                              : 'Your browser asks you to allow it.'
                          }}
                        }
                      </span>
                      @if (saving() === 'PUSH') {
                        <hlm-spinner settingEnd aria-hidden="true" />
                      }
                      <hlm-switch
                        settingEnd
                        inputId="notify-push"
                        [aria-label]="'Notify me on this ' + (phone() ? 'phone' : 'browser')"
                        aria-describedby="notify-push-help"
                        [checked]="pushOn()"
                        [disabled]="saving() !== null || (!thisDevice() && support() !== 'ready')"
                        (checkedChange)="setPush($event)"
                      />
                    </div>
                  </li>
                }

                @if (s.email.offered) {
                  <li>
                    <div app-setting wrap class="min-h-16" name="Email" [opens]="false">
                      <app-tile settingLead icon="lucideMail" />
                      <span settingValue id="notify-email-help" class="wrap-anywhere"
                        >To {{ s.email.address }}</span
                      >
                      <hlm-switch
                        settingEnd
                        inputId="notify-email"
                        aria-label="Notify me by email"
                        aria-describedby="notify-email-help"
                        [checked]="on().EMAIL"
                        [disabled]="saving() !== null"
                        (checkedChange)="setOn('EMAIL', $event)"
                      />
                    </div>
                  </li>
                }

                @for (chat of chats(); track chat.channel) {
                  <li>
                    <div app-setting wrap class="min-h-16" [name]="chat.name" [opens]="false">
                      <app-tile settingLead icon="lucideMessagesSquare" />
                      <span settingValue [id]="'notify-' + chat.id + '-help'">
                        @if (chat.mine.linked) {
                          To
                          <span [attr.data-testid]="chat.id + '-account'">{{
                            chat.mine.account ?? 'your linked user'
                          }}</span>
                          in {{ chat.mine.chat }}, from the Tinfirm bot
                        } @else {
                          <span [attr.data-testid]="chat.id + '-unlinked'"
                            >Not linked. Write to the Tinfirm bot in {{ chat.name }}, and open the
                            link it answers with.</span
                          >
                        }
                      </span>
                      @if (chat.mine.linked) {
                        <hlm-switch
                          settingEnd
                          [inputId]="'notify-' + chat.id"
                          [aria-label]="'Notify me by ' + chat.name"
                          [aria-describedby]="'notify-' + chat.id + '-help'"
                          [checked]="on()[chat.channel]"
                          [disabled]="saving() !== null"
                          (checkedChange)="setOn(chat.channel, $event)"
                        />
                      } @else {
                        <a
                          settingEnd
                          hlmBtn
                          variant="outline"
                          size="sm"
                          class="max-md:h-10"
                          [attr.data-testid]="'link-' + chat.id"
                          [attr.aria-describedby]="'notify-' + chat.id + '-help'"
                          [routerLink]="['/c', current.id(), 'accounts']"
                          >Your accounts</a
                        >
                      }
                    </div>
                  </li>
                }

                @if (s.telegram.offered) {
                  @let connected = s.telegram.connected && !s.telegram.problem;
                  <li>
                    <div
                      app-setting
                      wrap
                      class="min-h-16"
                      name="Telegram"
                      [tone]="s.telegram.problem && !link() ? 'fail' : 'muted'"
                      [opens]="false"
                    >
                      <app-tile settingLead icon="lucideSend" />
                      <span settingValue>
                        @if (link(); as waiting) {
                          Waits until {{ clock(waiting.expiresAt) }} for
                          <b class="font-semibold">Start</b> in Telegram
                        } @else if (s.telegram.problem; as problem) {
                          <span data-testid="telegram-problem">{{ problem }}</span>
                        } @else if (connected) {
                          To <span data-testid="telegram-account">{{ s.telegram.account }}</span>,
                          from &#64;{{ s.telegram.botUsername }}
                        } @else {
                          Not connected
                        }
                      </span>
                      @if (connected && !link()) {
                        <button
                          settingEnd
                          hlmBtn
                          variant="outline"
                          size="sm"
                          type="button"
                          class="max-md:h-10"
                          data-testid="telegram-disconnect"
                          aria-label="Disconnect Telegram"
                          [disabled]="saving() !== null"
                          (click)="disconnectTelegram()"
                        >
                          Disconnect
                        </button>
                      } @else {
                        <button
                          settingEnd
                          hlmBtn
                          variant="outline"
                          size="sm"
                          type="button"
                          class="max-md:h-10"
                          data-testid="telegram-connect"
                          [attr.aria-label]="
                            s.telegram.connected ? 'Connect again to Telegram' : 'Connect Telegram'
                          "
                          [disabled]="saving() !== null"
                          (click)="connectTelegram()"
                        >
                          @if (saving() === 'TELEGRAM') {
                            <hlm-spinner aria-hidden="true" />
                          }
                          {{ s.telegram.connected ? 'Connect again' : 'Connect' }}
                        </button>
                      }
                    </div>
                  </li>
                }
              </app-row-group>
            </app-sheet>
            @if (error(); as message) {
              <p class="text-destructive text-sm" role="alert" data-testid="notifications-error">
                {{ message }}
              </p>
            }
          </section>

          @if (s.push.offered && otherDevices().length > 0) {
            <section
              class="flex flex-col gap-2"
              aria-labelledby="devices-title"
              data-testid="other-devices"
            >
              <h2 id="devices-title" [class]="sectionTitle">Your other browsers</h2>
              <app-sheet card>
                <app-row-group label="Your other browsers">
                  @for (device of otherDevices(); track device.id) {
                    <li>
                      <div
                        app-setting
                        class="min-h-16"
                        [name]="device.label"
                        [value]="'Since ' + day(device.createdAt)"
                        [opens]="false"
                      >
                        <app-tile settingLead [icon]="deviceIcon(device)" />
                        <button
                          settingEnd
                          hlmBtn
                          variant="outline"
                          size="sm"
                          type="button"
                          class="max-md:h-10"
                          [attr.aria-label]="'Remove ' + device.label"
                          [disabled]="saving() !== null"
                          (click)="removeDevice(device)"
                        >
                          Remove
                        </button>
                      </div>
                    </li>
                  }
                </app-row-group>
              </app-sheet>
            </section>
          }

          <div class="flex flex-col gap-2">
            <app-sheet card>
              <button
                app-setting
                type="button"
                class="disabled:opacity-60"
                name="Send a test"
                icon="lucideBellRing"
                data-testid="send-test"
                [value]="testable().length ? 'To everything that is on' : 'Nothing is on yet'"
                [disabled]="testing() || testable().length === 0"
                (click)="test()"
              >
                @if (testing()) {
                  <hlm-spinner settingEnd aria-hidden="true" />
                }
              </button>
            </app-sheet>
            <div
              #results
              class="flex scroll-mb-4 flex-col gap-1 text-sm empty:hidden"
              role="status"
            >
              @if (tested(); as results) {
                @if (sentTo(); as names) {
                  <p data-testid="tested">Sent to {{ names }}. It arrives in a moment.</p>
                }
                @for (result of results; track result.name) {
                  @if (result.problem; as problem) {
                    <p class="text-destructive" data-testid="test-failed">
                      Not sent to {{ result.name }}. {{ problem }}
                    </p>
                  }
                }
              }
            </div>
          </div>

          <p
            class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty"
            data-testid="notifications-notes"
          >
            @if (off(); as names) {
              <span data-testid="channels-off">
                {{ names }} off for the whole company.
                @if (manages()) {
                  <a
                    class="text-primary font-semibold underline underline-offset-4"
                    [routerLink]="['/c', current.id(), 'settings', 'notifications']"
                    >Choose the company’s channels</a
                  >.
                } @else {
                  Admins switch that on under Settings.
                }
              </span>
            }
            Slack, Teams and Telegram can read the messages they bring you. Of a confidential
            conversation only the agent’s name is sent.
          </p>
        </div>
      }
    </app-place-page>

    <app-panel
      heading="Connect Telegram"
      width="narrow"
      testId="telegram-panel"
      [open]="linkOpen() && link() !== null"
      (closed)="linkOpen.set(false)"
    >
      @if (link(); as waiting) {
        <div class="flex flex-col gap-3.5">
          <ol class="m-0 list-decimal ps-5 text-[0.9375rem] leading-[1.625rem]">
            <li>Open &#64;{{ settings.value()?.telegram?.botUsername }} in Telegram.</li>
            <li>Press <b class="font-semibold">Start</b>.</li>
          </ol>
          <p class="text-muted-foreground flex items-center gap-2.5 text-sm" role="status">
            <hlm-spinner class="text-primary" aria-hidden="true" />
            This page sees it when you have done it.
          </p>
          <p class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty">
            The link works once, until {{ clock(waiting.expiresAt) }}. Keep it to yourself: whoever
            opens it gets your messages.
          </p>
          @if (settings.value()?.telegram?.linkProblem; as problem) {
            <p class="text-destructive text-sm" role="alert">{{ problem }}</p>
          }
        </div>
      }
      <a
        panelFoot
        hlmBtn
        class="max-md:flex-1"
        target="_blank"
        rel="noopener noreferrer"
        data-testid="telegram-open"
        [href]="link()?.url"
      >
        <ng-icon name="lucideExternalLink" aria-hidden="true" />
        Open Telegram
        <span class="sr-only">(opens in a new tab)</span>
      </a>
    </app-panel>
  `,
})
export class NotificationsPage {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly session = inject(Session);
  private readonly push = inject(BrowserPush);
  protected readonly current = inject(CurrentCompany);

  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly sectionTitle =
    'text-muted-foreground text-[0.8125rem] leading-[1.125rem] font-semibold';
  protected readonly day = formatDay;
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
  protected readonly testing = signal(false);
  private readonly results = viewChild<ElementRef<HTMLElement>>('results');
  private readonly injector = inject(Injector);
  protected readonly tested = signal<readonly Tested[] | null>(null);
  /** The channels that took the test, in words. */
  protected readonly sentTo = computed(() =>
    joinWords((this.tested() ?? []).filter(({ problem }) => !problem).map(({ name }) => name)),
  );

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

  /** The link that connects Telegram, while it waits to be opened, and whether its panel is open. */
  protected readonly link = signal<TelegramLink | null>(null);
  protected readonly linkOpen = signal(false);

  /** Every channel that is on, as a test message names it. */
  protected readonly testable = computed(() => {
    const settings = this.loaded();
    if (!settings) return [];
    const { push, telegram } = settings;
    const devices = push.offered ? push.devices.length : 0;
    const here = this.phone() ? 'this phone' : 'this browser';
    const on = this.on();
    const channels: { channel: NotificationChannel; name: string; on: boolean }[] = [
      {
        channel: 'PUSH',
        name: this.thisDevice() && devices === 1 ? here : 'your browsers',
        on: devices > 0,
      },
      { channel: 'EMAIL', name: 'your email', on: settings.email.offered && on.EMAIL },
      ...this.chats().map(({ channel, name, mine }) => ({
        channel,
        name,
        on: mine.linked && on[channel],
      })),
      {
        channel: 'TELEGRAM',
        name: 'Telegram',
        on: telegram.offered && telegram.connected && !telegram.problem,
      },
    ];
    return channels.filter((channel) => channel.on);
  });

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
      this.notify.success(`${device.label} is removed`);
    });
  }

  protected deviceIcon(device: PushDevice): string {
    return /Android|iPhone|iPad/.test(device.label) ? 'lucideSmartphone' : 'lucideMonitor';
  }

  protected async connectTelegram(): Promise<void> {
    this.linkOpen.set(true);
    // One that waits still works.
    if (this.link()) return;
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

  /** Sends a test message on every channel that is on, and says what each came to. */
  protected async test(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId || this.testing()) return;
    this.testing.set(true);
    this.tested.set(null);
    const results = await Promise.all(
      this.testable().map(async ({ channel, name }): Promise<Tested> => {
        try {
          const result = await this.api.invoke(testMyNotifications, {
            companyId,
            body: { channel },
          });
          if (result.delivered) return { name };
          return { name, problem: result.problem ?? 'The channel did not take it.' };
        } catch (error) {
          return { name, problem: problemMessage(error) };
        }
      }),
    );
    this.tested.set(results);
    this.testing.set(false);
    // On a phone they are under the last line of the page.
    afterNextRender(() => this.results()?.nativeElement.scrollIntoView?.({ block: 'nearest' }), {
      injector: this.injector,
    });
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
