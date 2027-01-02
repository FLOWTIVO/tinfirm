import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  resource,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideActivity,
  lucideFlaskConical,
  lucidePause,
  lucidePencil,
  lucidePlay,
  lucidePlus,
  lucideTrash2,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { deleteSystem, getSystem } from '../../../api/generated/functions';
import type { ExternalSystem, KillSwitch, SystemCredential } from '../../../api/generated/models';
import { toProblem } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { InboxCounts } from '../../../core/inbox-counts';
import { KillSwitchState } from '../../../core/kill-switch-state';
import { ListChanges } from '../../../core/list-changes';
import { mediaQuery, PHONE_SCREEN, THREE_COLUMNS } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { sameParams } from '../../../core/paged-resource';
import { managesCompany } from '../../../core/permissions';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ActionsMenu, type MenuAction } from '../../../shared/place/actions-menu';
import { Notice } from '../../../shared/place/notice';
import { StateText } from '../../../shared/place/state-text';
import { THING, type ThingTab } from '../../../shared/place/thing-page';
import { Tile } from '../../../shared/place/tile';
import { provideSystemIcons, SYSTEM_KIND_ICONS } from '../../../shared/system-icons';
import { Time } from '../../../shared/time';
import { withPeriod } from '../../../shared/words';
import { NotFound } from '../../not-found';
import { ChatChannels } from './chat/chat-channels';
import { takesSignIn, takesToken } from './credential-labels';
import { SystemAbout } from './system-about';
import { SystemCredentials } from './system-credentials';
import { SystemDialog } from './system-dialog';
import { isChatKind, managesSystem, systemKind } from './system-kinds';
import { SystemPause } from './system-pause';
import { SystemRepositories } from './system-repositories';
import { SystemSetup } from './system-setup';
import { feedStateOf, systemMeta, systemState } from './system-state';
import { SystemTest } from './system-test';
import { SystemTools, type ToolsSummary } from './system-tools';
import {
  connectionLine,
  feedLine,
  removalEffects,
  standingTest,
  SYSTEM_PAGE_MESSAGES,
  type SystemTab,
  systemTabs,
  TAB_LABELS,
} from './system-words';
import { type DeliveriesSummary, WebhookDeliveries } from './webhook/webhook-deliveries';
import { WebhookMapping } from './webhook/webhook-mapping';

/** What the reader may do with the system; each is a button, or a line of the menu. */
type Action =
  | 'resume-system'
  | 'test-again'
  | 'set-bot'
  | 'add-credential'
  | 'add-repository'
  | 'mapping-try-open'
  | 'mapping-save'
  | 'open-test'
  | 'edit-system'
  | 'pause-system'
  | 'delete-system';

/** The tabs of earlier addresses: links in mails and messages keep working. */
const EARLIER_TABS: Record<string, SystemTab> = { bot: 'setup', triggers: 'setup' };

/**
 * A system (the web plan §5, Systems; ADR-0146), `systems/:systemId`: its parts as tabs, by kind
 * (`systemTabs`), what is looked at most often first and its setup last. For OWNER and ADMIN, and a
 * personal MCP server for its owner, who comes to it from Accounts. What stands in the way is said
 * above the first part: that it is paused, by whom and why (the kill switch of plan §11.7), that it
 * did not answer, that Slack stopped sending its events, that a chat has no bot; and the answer is
 * the page's main button, which else adds to the part that is open. The rest stands under the three
 * dots: test, change, pause and remove. The counts on the tabs come from the parts themselves, which
 * stay rendered behind the open one.
 */
@Component({
  selector: 'app-system-page',
  imports: [
    ActionsMenu,
    ChatChannels,
    ConfirmDialog,
    ErrorState,
    HlmButton,
    HlmSpinner,
    ListSkeleton,
    NgIcon,
    NgTemplateOutlet,
    NotFound,
    Notice,
    StateText,
    RouterLink,
    SystemAbout,
    SystemCredentials,
    SystemDialog,
    SystemPause,
    SystemRepositories,
    SystemSetup,
    SystemTest,
    SystemTools,
    Tile,
    Time,
    WebhookDeliveries,
    WebhookMapping,
    ...THING,
  ],
  providers: [
    provideSystemIcons(),
    provideIcons({
      lucideActivity,
      lucideFlaskConical,
      lucidePause,
      lucidePencil,
      lucidePlay,
      lucidePlus,
      lucideTrash2,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id() ?? '';
    @let s = system();
    @if (notFound()) {
      <app-not-found />
    } @else {
      <ng-template #mainActions>
        @for (action of main(); track action) {
          @switch (action) {
            @case ('mapping-save') {
              <button
                hlmBtn
                type="submit"
                form="mapping-form"
                class="max-md:flex-1"
                data-testid="mapping-save"
                [disabled]="!mapping()?.dirty() || mapping()?.saving()"
              >
                @if (mapping()?.saving()) {
                  <hlm-spinner aria-hidden="true" />
                }
                Save
              </button>
            }
            @default {
              <button
                hlmBtn
                type="button"
                class="max-md:flex-1"
                [attr.data-testid]="action"
                [disabled]="action === 'test-again' && testing()"
                [variant]="primary(action) ? 'default' : 'outline'"
                (click)="pick(action)"
              >
                @if (action === 'test-again' && testing()) {
                  <hlm-spinner aria-hidden="true" />
                } @else {
                  <ng-icon aria-hidden="true" [name]="buttons[action].icon" />
                }
                {{ buttons[action].label }}
              </button>
            }
          }
        }
      </ng-template>

      <app-thing-page
        [back]="back().link"
        [backLabel]="back().label"
        [backQuery]="{ tab: null, kind: null }"
        [beside]="beside()"
        [heading]="s?.name ?? 'System'"
        [keepQuery]="back().list"
        [tab]="shown()"
        [tabs]="tabRows()"
        (tabChange)="openTab($event)"
      >
        @if (s) {
          <app-tile thingLead [icon]="kindIcons[s.kind]" [off]="!!s.paused" />
        }
        @if (s && state(); as st) {
          <ng-container thingState>
            <app-state [attr.data-testid]="'system-' + st.id" [title]="st.text" [tone]="st.tone">{{
              st.word
            }}</app-state>
            <span class="truncate" data-testid="system-meta">· {{ meta() }}</span>
          </ng-container>
        }
        @if (s) {
          <ng-container thingActions>
            @if (!phone()) {
              <ng-container [ngTemplateOutlet]="mainActions" />
            }
            <app-actions-menu
              testId="system-menu"
              [actions]="menu()"
              [heading]="s.name"
              (picked)="pick($event)"
            />
          </ng-container>
        }

        @if (systemRes.error() && !s) {
          <app-error-state
            class="block p-4"
            heading="Couldn't load the system"
            [error]="systemRes.error()"
            (retry)="systemRes.reload()"
          />
        } @else if (!s) {
          <app-list-skeleton class="block p-4" label="Loading the system" [rows]="5" />
        } @else {
          @if (shown() === tabs()[0]) {
            <div class="flex flex-col gap-3 border-b p-4 empty:hidden">
              @if (s.paused) {
                <app-notice data-testid="system-paused-note">
                  <p class="font-semibold">
                    @if (pausedSwitch(); as kill) {
                      Paused by {{ kill.byName ?? 'an admin' }}{{ kill.since ? ',' : '' }}
                      @if (kill.since; as since) {
                        <app-time mode="clock" [value]="since" />
                      }
                    } @else {
                      Paused by an admin
                    }
                  </p>
                  <p>
                    @if (pausedSwitch()?.reason; as reason) {
                      <span data-testid="system-paused-reason">“{{ reason }}”</span>
                    }
                    {{ pauseMeans() }}
                  </p>
                </app-notice>
              } @else if (failure(); as what) {
                <app-notice
                  data-testid="system-unreachable-note"
                  tone="fail"
                  [heading]="what.heading"
                >
                  <p>
                    @if (what.at; as at) {
                      The last test failed <app-time mode="clock" [value]="at" />.
                    }
                    {{ what.means }}
                  </p>
                  @if (what.reason) {
                    <p
                      class="text-muted-foreground pt-1 font-mono text-xs wrap-anywhere"
                      data-testid="system-last-error"
                    >
                      {{ what.reason }}
                    </p>
                  }
                </app-notice>
              }
              @if (silent(); as item) {
                <app-notice data-testid="chat-silent" role="alert" tone="human">
                  <p class="font-semibold">
                    Slack stopped sending events <app-time [value]="item.since" />
                  </p>
                  <p>{{ item.chat?.text }}</p>
                </app-notice>
              }
              @if (!s.paused && s.chat && !s.chat.botSet) {
                <app-notice
                  data-testid="system-no-bot-note"
                  heading="It has no bot yet"
                  [tone]="canManage() ? 'human' : 'muted'"
                >
                  What people write there is checked and dropped, and nobody is answered.
                </app-notice>
              }
              @if (s.personal) {
                <app-notice data-testid="system-personal">
                  Your own MCP server: it acts for you only, with
                  <a
                    class="font-semibold underline underline-offset-2"
                    data-testid="system-own-account"
                    [fragment]="'system-' + s.id"
                    [routerLink]="['/c', companyId, 'accounts']"
                    >your own account</a
                  >, and nobody else sees it, admins included.
                </app-notice>
              }
            </div>
          }

          @for (part of tabs(); track part) {
            <div [hidden]="shown() !== part" [attr.data-part]="part">
              @switch (part) {
                @case ('accounts') {
                  <app-system-credentials
                    [companyId]="companyId"
                    [system]="s"
                    (credentials)="onCredentials($event)"
                  />
                }
                @case ('tools') {
                  <app-system-tools
                    [canManage]="canManage()"
                    [companyId]="companyId"
                    [credentials]="credentials()"
                    [shown]="shown() === 'tools'"
                    [system]="s"
                    (catalogueRead)="systemRes.reload()"
                    (credentialAdded)="accounts()?.reload()"
                    (summary)="onTools($event)"
                  />
                }
                @case ('repositories') {
                  <app-system-repositories
                    [canManage]="canManage()"
                    [companyId]="companyId"
                    [system]="s"
                    (count)="repositoryCount.set($event)"
                  />
                }
                @case ('channels') {
                  <app-chat-channels
                    [companyId]="companyId"
                    [system]="s"
                    (count)="channelCount.set($event)"
                  />
                }
                @case ('deliveries') {
                  <app-webhook-deliveries
                    [companyId]="companyId"
                    [reading]="testing()"
                    [system]="s"
                    (read)="test()?.show(); test()?.run()"
                    (summary)="deliveries.set($event)"
                  />
                }
                @case ('mapping') {
                  <app-webhook-mapping
                    [canManage]="canManage()"
                    [companyId]="companyId"
                    [latest]="deliveries()?.latest ?? null"
                    [system]="s"
                    (saved)="onChanged($event)"
                  />
                }
                @case ('setup') {
                  <app-system-setup
                    [asksTriggers]="tab() === 'triggers'"
                    [canManage]="canManage()"
                    [companyId]="companyId"
                    [connection]="connection()"
                    [connectionFails]="connectionFails()"
                    [system]="s"
                    (edit)="dialog()?.open?.set(true)"
                    (reload)="reload()"
                    (saved)="onChanged($event)"
                    (test)="test()?.show()"
                    (tokenStored)="onTokenStored()"
                  />
                }
              }
            </div>
          }
        }

        @if (s && shown() === tabs()[0] && describes()) {
          <app-system-about
            thingAside
            [canManage]="canManage()"
            [connection]="testable() ? connection() : ''"
            [system]="s"
            [triggers]="setup()?.count() ?? null"
            (edit)="dialog()?.open?.set(true)"
            (openTriggers)="openTriggers()"
            (test)="test()?.show()"
          />
        }
        @if (s && phone() && main().length > 0) {
          <div thingFoot class="flex min-w-0 flex-1 gap-2.5">
            <ng-container [ngTemplateOutlet]="mainActions" />
          </div>
        }
      </app-thing-page>

      @if (s && canManage()) {
        <app-system-dialog [system]="s" (saved)="onEdited($event)" />
        <app-system-test
          [companyId]="companyId"
          [credentials]="takesAccounts() ? credentials() : null"
          [system]="s"
          (addAccount)="addAccount()"
          (tested)="onTested()"
        />
        <app-system-pause
          [companyId]="companyId"
          [pausedBy]="pausedSwitch()"
          [system]="s"
          (changed)="reload()"
        />
        <app-confirm-dialog
          confirmTestId="confirm-delete-system"
          testId="delete-system-dialog"
          [busy]="deleting.busy()"
          [confirmLabel]="'Remove ' + deleting.subject()?.name"
          [error]="deleting.error()"
          [heading]="'Remove ' + deleting.subject()?.name + '?'"
          [open]="deleting.open()"
          (closed)="deleting.close()"
          (confirm)="confirmDelete()"
        >
          This cannot be undone. Conversations that used it stay and can be read.
          <ul
            confirmDetails
            class="flex list-disc flex-col gap-1.5 rounded-xl border py-3 ps-8 pe-3.5 text-sm text-pretty"
            data-testid="remove-effects"
          >
            @for (line of removeEffects(); track $index) {
              <li>{{ line }}</li>
            }
          </ul>
        </app-confirm-dialog>
      }
    }
  `,
})
export class SystemPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);
  private readonly inbox = inject(InboxCounts);
  private readonly lists = inject(ListChanges);
  private readonly killSwitches = inject(KillSwitchState);
  protected readonly current = inject(CurrentCompany);
  private readonly fragment = toSignal(inject(ActivatedRoute).fragment);

  /** The route's `:systemId`. */
  readonly systemId = input.required<string>();
  /** `?tab=`: the part that is open, where it is not the first. */
  readonly tab = input<string | undefined>();

  protected readonly kindIcons = SYSTEM_KIND_ICONS;
  protected readonly phone = mediaQuery(PHONE_SCREEN);
  private readonly threeColumns = mediaQuery(THREE_COLUMNS);
  private readonly admin = computed(() => managesCompany(this.current.access()));
  /** The list stands beside the page; a member, who sees their own server only, has none. */
  protected readonly beside = computed(() => this.threeColumns() && this.admin());

  protected readonly buttons: Record<
    Exclude<Action, 'mapping-save'>,
    { label: string; icon: string }
  > = {
    'resume-system': { label: 'Resume', icon: 'lucidePlay' },
    'test-again': { label: 'Test again', icon: 'lucideActivity' },
    'set-bot': { label: 'Set the bot', icon: 'lucidePlus' },
    'add-credential': { label: 'Add an account', icon: 'lucidePlus' },
    'add-repository': { label: 'Add a repository', icon: 'lucidePlus' },
    'mapping-try-open': { label: 'Try it', icon: 'lucideFlaskConical' },
    'open-test': { label: 'Test', icon: 'lucideActivity' },
    'edit-system': { label: 'Change', icon: 'lucidePencil' },
    'pause-system': { label: 'Pause', icon: 'lucidePause' },
    'delete-system': { label: 'Remove', icon: 'lucideTrash2' },
  };

  private readonly key = computed(
    () => {
      const companyId = this.current.id();
      return companyId ? { companyId, systemId: this.systemId() } : undefined;
    },
    { equal: sameParams },
  );
  protected readonly systemRes = resource({
    params: () => this.key(),
    loader: ({ params }) => this.api.invoke(getSystem, params),
  });
  /** The system as last read or changed here. */
  protected readonly system = linkedSignal<ExternalSystem | undefined>(() => {
    const value = this.systemRes.hasValue() ? this.systemRes.value() : undefined;
    return value?.id === this.systemId() ? value : undefined;
  });
  protected readonly notFound = computed(() => toProblem(this.systemRes.error()).status === 404);

  private readonly feed = computed(() => this.system()?.kind === 'FEED');
  /** Something to reach and test: an address, and not a webhook, which is called instead. */
  protected readonly testable = computed(() => {
    const system = this.system();
    return !!system?.baseUrl && system.kind !== 'WEBHOOK';
  });
  protected readonly canManage = computed(() => {
    const system = this.system();
    return !!system && managesSystem(system, this.admin());
  });
  /** A company system's kill switch, OWNER and ADMIN; a personal server is stopped otherwise. */
  private readonly canPause = computed(() => this.admin() && !this.system()?.personal);
  /** The facts at the side: of what agents work with, where the first part does not say them. */
  protected readonly describes = computed(() => {
    const kind = this.system()?.kind;
    return !!kind && !isChatKind(kind) && kind !== 'WEBHOOK' && kind !== 'FEED';
  });
  /** A personal server's page is reached from Accounts; a company system's from Systems. */
  protected readonly back = computed(() =>
    this.admin()
      ? { label: 'systems', link: ['/c', this.current.id(), 'systems'], list: true }
      : { label: 'your accounts', link: ['/c', this.current.id(), 'accounts'], list: false },
  );

  // --- How it stands --------------------------------------------------------------------------

  /** The paused system's switch: who paused it, when and why (admins read the switches). */
  protected readonly pausedSwitch = computed<KillSwitch | null>(() => {
    const system = this.system();
    const state = this.killSwitches.switches;
    if (!system?.paused || !state.hasValue()) return null;
    return (
      state.value()?.switches.find((k) => k.kind === 'SYSTEM_PAUSED' && k.targetId === system.id) ??
      null
    );
  });
  /** Its own state: what its tools and accounts wait for, their tabs say. */
  protected readonly state = computed(() => {
    const system = this.system();
    if (!system) return null;
    const feed = this.deliveries()?.feed;
    return this.feed() && feed
      ? feedStateOf(system, feed, this.pausedSwitch())
      : systemState({ ...system, toolsToConfirm: 0 }, null, this.pausedSwitch());
  });
  protected readonly meta = computed(() => {
    const system = this.system();
    return system ? systemMeta(system) : '';
  });
  protected readonly connection = computed(() => {
    const system = this.system();
    if (!system) return '';
    return this.feed() ? feedLine(this.deliveries()?.feed ?? null) : connectionLine(system);
  });
  protected readonly connectionFails = computed(() =>
    this.feed() ? !!this.deliveries()?.feed?.lastError : this.system()?.status === 'ERROR',
  );
  /** What a pause stops, for its kind. */
  protected readonly pauseMeans = computed(() => {
    switch (this.system()?.kind) {
      case 'WEBHOOK':
        return 'Nothing it sends is taken and its triggers wait until it is resumed.';
      case 'FEED':
        return 'Tinfirm does not read it and its triggers wait until it is resumed.';
      default:
        return 'Its accounts act for nothing, its tools are offered to no agent and its triggers wait until it is resumed. Testing and connecting accounts wait too.';
    }
  });
  /** That it did not answer, and what that means; null while it does. */
  protected readonly failure = computed(() => {
    const system = this.system();
    if (!system) return null;
    if (this.feed()) {
      const feed = this.deliveries()?.feed;
      if (!feed?.lastError) return null;
      return {
        heading: 'Its last read failed',
        at: null,
        means:
          feed.failures > 1
            ? `${feed.failures} reads in a row failed; each waits longer, up to 30 minutes. Its triggers start nothing until one works.`
            : 'Tinfirm tries again by itself. Its triggers start nothing until a read works.',
        reason: feed.lastError,
      };
    }
    if (system.status !== 'ERROR' || system.kind === 'WEBHOOK') return null;
    const last = standingTest(system);
    const reason = last?.error?.trim() || system.lastError?.trim() || 'No reason was given';
    if (isChatKind(system.kind)) {
      return {
        heading: 'Its bot does not work',
        at: last?.at ?? null,
        means: 'Nobody is answered there until it does.',
        reason,
      };
    }
    const tools = !last && !!system.lastTest?.ok && systemKind(system.kind).tools === 'catalogue';
    return {
      heading: tools ? 'Its tools could not be read' : `${system.name} did not answer`,
      at: last?.at ?? null,
      means: tools
        ? 'The tools stay as they were. Agents may not reach it either.'
        : `${system.personal ? 'Your conversations' : 'Agents and triggers'} cannot work with it until it answers.`,
      reason: withPeriod(reason),
    };
  });
  /** The admins' item of a Slack system whose events stopped (`CHAT_SUBSCRIPTION_SILENT`), if any. */
  protected readonly silent = computed(() =>
    this.inbox
      .items()
      .find(
        (item) =>
          item.kind === 'CHAT_SUBSCRIPTION_SILENT' && item.chat?.systemId === this.systemId(),
      ),
  );

  // --- Its parts ------------------------------------------------------------------------------

  /** What each part counts, as it says once read; empty again for another system. */
  protected readonly repositoryCount = linkedSignal<string, string | null>({
    source: this.systemId,
    computation: () => null,
  });
  private readonly tools = linkedSignal<string, ToolsSummary | null>({
    source: this.systemId,
    computation: () => null,
  });
  protected readonly channelCount = linkedSignal<string, number | null>({
    source: this.systemId,
    computation: () => null,
  });
  protected readonly deliveries = linkedSignal<string, DeliveriesSummary | null>({
    source: this.systemId,
    computation: () => null,
  });
  /** The company's accounts on it, as their part read them; null until then. */
  protected readonly credentials = linkedSignal<string, readonly SystemCredential[] | null>({
    source: this.systemId,
    computation: () => null,
  });

  protected readonly tabs = computed(() => {
    const system = this.system();
    return system ? systemTabs(system, this.canManage()) : [];
  });
  protected readonly tabRows = computed<ThingTab[]>(() => {
    const toConfirm = this.canManage() ? (this.tools()?.toConfirm ?? 0) : 0;
    const counts: Partial<Record<SystemTab, string | number | undefined>> = {
      accounts: this.credentials()?.length,
      tools: this.tools()?.count,
      repositories: this.repositoryCount() ?? undefined,
      channels: this.channelCount() ?? undefined,
      deliveries: this.deliveries()?.count,
    };
    return this.tabs().map((id) => ({
      id,
      label: id === 'deliveries' && this.feed() ? 'Items' : TAB_LABELS[id],
      count: counts[id] === '0' ? undefined : counts[id],
      needs:
        (id === 'tools' && toConfirm > 0) ||
        (id === 'accounts' && !!this.credentials()?.some((c) => c.enabled && c.status !== 'OK')),
    }));
  });
  protected readonly shown = computed<SystemTab>(() => {
    const tabs = this.tabs();
    const asked = this.tab() ?? '';
    const wanted = (EARLIER_TABS[asked] ?? asked) as SystemTab;
    if (tabs.includes(wanted)) return wanted;
    if (this.fragment()?.startsWith('credential-') && tabs.includes('accounts')) return 'accounts';
    return tabs[0] ?? 'setup';
  });

  protected readonly accounts = viewChild(SystemCredentials);
  private readonly repositories = viewChild(SystemRepositories);
  protected readonly mapping = viewChild(WebhookMapping);
  private readonly deliveriesPart = viewChild(WebhookDeliveries);
  protected readonly setup = viewChild(SystemSetup);
  protected readonly test = viewChild(SystemTest);
  protected readonly dialog = viewChild(SystemDialog);
  private readonly pause = viewChild(SystemPause);
  protected readonly testing = computed(() => !!this.test()?.testing());
  protected readonly takesAccounts = computed(() => this.tabs().includes('accounts'));

  constructor() {
    // A sign-in started on another part comes back to the accounts, which say how it ended.
    effect(() => {
      if (!this.accounts()?.signIn.result()) return;
      if (untracked(this.shown) !== 'accounts') untracked(() => this.openTab('accounts'));
    });
  }

  protected openTab(id: string): void {
    void this.router.navigate([], {
      queryParams: { tab: id === this.tabs()[0] ? null : id },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected openTriggers(): void {
    void this.router.navigate([], {
      queryParams: { tab: 'triggers' },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected onCredentials(credentials: readonly SystemCredential[]): void {
    const before = this.credentials();
    this.credentials.set(credentials);
    // One was added, signed in again or removed: what waits in the inbox may be over.
    if (before) this.inbox.refresh();
  }

  /** The list says how many tools wait to be confirmed. */
  protected onTools(tools: ToolsSummary): void {
    this.tools.set(tools);
    const system = this.system();
    if (!system || !this.canManage() || (system.toolsToConfirm ?? 0) === tools.toConfirm) return;
    this.system.set({ ...system, toolsToConfirm: tools.toConfirm });
    this.lists.changed('systems');
  }

  // --- What can be done -----------------------------------------------------------------------

  /** The page's buttons: what it waits for, else what the open part takes. */
  protected readonly main = computed<Action[]>(() => {
    const system = this.system();
    if (!system || !this.canManage()) return [];
    if (system.paused) return this.canPause() ? ['resume-system'] : [];
    const first = this.shown() === this.tabs()[0];
    if (first && system.chat && !system.chat.botSet) return ['set-bot'];
    const again: Action[] =
      first && this.failure() && this.testable() && !this.feed() ? ['test-again'] : [];
    switch (this.shown()) {
      case 'accounts':
        return takesToken(system) || takesSignIn(system) ? [...again, 'add-credential'] : again;
      case 'repositories':
        return ['add-repository'];
      case 'mapping':
        return ['mapping-try-open', 'mapping-save'];
      default:
        return again;
    }
  });

  protected primary(action: Action): boolean {
    return action === 'resume-system' || action === 'test-again' || action === 'set-bot';
  }

  protected readonly menu = computed<MenuAction[]>(() => {
    const system = this.system();
    if (!system || !this.canManage()) return [];
    const actions: MenuAction[] = [];
    if (this.testable() && !system.paused) {
      actions.push({
        id: 'open-test',
        label: this.feed() ? 'Read it now' : 'Test',
        icon: 'lucideActivity',
        note: this.connection(),
      });
    }
    actions.push({ id: 'edit-system', label: 'Change', icon: 'lucidePencil' });
    if (this.canPause()) {
      actions.push(
        system.paused
          ? { id: 'resume-system', label: 'Resume', icon: 'lucidePlay' }
          : {
              id: 'pause-system',
              label: 'Pause',
              icon: 'lucidePause',
              note: this.pauseNote(),
            },
      );
    }
    actions.push({ id: 'delete-system', label: 'Remove', icon: 'lucideTrash2', danger: true });
    return actions;
  });

  private pauseNote(): string {
    switch (this.system()?.kind) {
      case 'WEBHOOK':
        return 'Nothing it sends is taken until you resume it';
      case 'FEED':
        return 'Tinfirm does not read it until you resume it';
      default:
        return 'Its accounts act for nothing until you resume it';
    }
  }

  protected pick(action: string): void {
    const system = this.system();
    if (!system) return;
    switch (action as Action) {
      case 'resume-system':
        this.pause()?.openResume();
        return;
      case 'pause-system':
        this.pause()?.openPause();
        return;
      case 'open-test':
        this.test()?.show();
        return;
      case 'test-again':
        this.test()?.show();
        void this.test()?.run();
        return;
      case 'set-bot':
        this.openTab('setup');
        this.setup()?.openBot();
        return;
      case 'add-credential':
        this.accounts()?.openAdd();
        return;
      case 'add-repository':
        this.repositories()?.openAdd();
        return;
      case 'mapping-try-open':
        this.mapping()?.openTry();
        return;
      case 'edit-system':
        this.dialog()?.open.set(true);
        return;
      case 'delete-system':
        this.deleting.ask(system);
        return;
      default:
    }
  }

  /** From a test that was asked for an account: the accounts, and what adds one. */
  protected addAccount(): void {
    this.openTab('accounts');
    this.accounts()?.openAdd();
  }

  protected onEdited(system: ExternalSystem): void {
    this.onChanged(system);
    this.notify.success(`${system.name} is saved`);
  }

  /** A part changed the system, and said so itself. */
  protected onChanged(system: ExternalSystem): void {
    this.system.set(system);
    this.lists.changed('systems');
  }

  /** Something changed that only the server says. */
  protected reload(): void {
    this.systemRes.reload();
    this.lists.changed('systems');
  }

  /** The outcome is the system's status now; a feed's read may have found new items. */
  protected onTested(): void {
    this.reload();
    this.deliveriesPart()?.reload();
  }

  /** A feed's token is tried at once. */
  protected onTokenStored(): void {
    this.reload();
    this.test()?.show();
    void this.test()?.run();
  }

  // --- Remove -------------------------------------------------------------------------------

  protected readonly deleting = new Confirmation<ExternalSystem>();
  protected readonly removeEffects = computed(() => {
    const system = this.system();
    return system
      ? removalEffects(system, {
          credentials: this.credentials()?.length ?? null,
          repositories: this.repositoryCount(),
          tools: this.tools()?.count ?? null,
          triggers: this.setup()?.count() ?? null,
        })
      : [];
  });

  protected async confirmDelete(): Promise<void> {
    const key = this.key();
    if (!key) return;
    const system = await this.deleting.run(
      () => this.api.invoke(deleteSystem, key),
      SYSTEM_PAGE_MESSAGES,
    );
    if (!system) return;
    this.notify.success(`${system.name} is removed`);
    this.lists.changed('systems');
    await this.router.navigate(this.back().link);
  }
}
