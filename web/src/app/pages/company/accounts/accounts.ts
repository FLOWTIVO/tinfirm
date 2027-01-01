import { NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DOCUMENT,
  effect,
  inject,
  Injector,
  input,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBadgeDollarSign,
  lucideBrainCircuit,
  lucideKeyRound,
  lucideLaptop,
  lucideX,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { Api } from '../../../api/generated/api';
import {
  disconnectMyAccount,
  getMyModelAccess,
  getSystemSettings,
  listMyAccounts,
  listRunnerHosts,
  startMyAccountSignIn,
} from '../../../api/generated/functions';
import type { Account, ExternalSystem, MyAccount, RunnerHost } from '../../../api/generated/models';
import { BrowserNavigation } from '../../../core/browser-navigation';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { bringIntoView } from '../../../core/fragment-focus';
import { mediaQuery, PHONE_SCREEN, WIDE_SCREEN } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { pagedResource } from '../../../core/paged-resource';
import { managesCompany } from '../../../core/permissions';
import { pollWhileVisible } from '../../../core/polling';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { BudgetLine } from '../../../shared/place/budget-line';
import { Notice } from '../../../shared/place/notice';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import type { Tone } from '../../../shared/place/state-text';
import { HostCapacity } from '../../../shared/runner-hosts/host-capacity';
import { RegisterRunnerHostDialog } from '../../../shared/runner-hosts/register-runner-host-dialog';
import { hostState } from '../../../shared/runner-hosts/runner-host-view';
import { signInReturn, signInReturnTo } from '../../../shared/sign-in-result';
import { provideSystemIcons, SYSTEM_KIND_ICONS } from '../../../shared/system-icons';
import { accountProblemMessage } from '../../../shared/token-hints';
import { isChatKind, systemKind } from '../systems/system-kinds';
import { AddMcpServerDialog } from './add-mcp-server-dialog';
import { budgetView } from './budget-view';
import { chatLinkView } from './chat-link-view';
import { MyAccountPanel } from './my-account-panel';
import { myAccountView } from './my-account-view';
import { MyBudgetPanel } from './my-budget-panel';
import { MyChatPanel } from './my-chat-panel';
import { MyChatPreference } from './my-chat-preference';
import { MyHostPanel } from './my-host-panel';
import { modelKeyNote, MyModelKey } from './my-model-key';
import { MySubscriptionsPanel, subscriptionsNote } from './my-subscriptions-panel';

const CAPACITY_ERRORS = {
  'status:404': 'This runner host no longer exists. Reload the page.',
  VALIDATION_FAILED: 'Choose a number from 1 to 16.',
};

/** A system in the list: whom the reader acts as on it, and what its row opens. */
interface Row {
  readonly item: MyAccount;
  readonly part: 'company' | 'chat' | 'personal';
  readonly icon: string;
  readonly state: { readonly tone: Tone; readonly word: string } | null;
  readonly note: string;
  readonly off: boolean;
  /** Its panel, its own page (a personal server that has all it needs), or nothing. */
  readonly opens: 'panel' | 'page' | null;
}

/** A panel that is open over the page, with what it is about. */
type Open =
  | { readonly panel: 'account' | 'chat' | 'host'; readonly id: string }
  | { readonly panel: 'key' | 'budget' | 'subscriptions' | 'add-server' | 'add-host' };

/**
 * You, Accounts, `/c/:companyId/accounts` (plan §3, §5, §10 question 4; ADR-0146): who the reader
 * acts as and who pays, on one page. Their budget; what needs them, such as an account to sign in
 * again; per system how a conversation of theirs would act there now (`MyAccount.binding`); the
 * chats; their own MCP servers and runner hosts; and what pays instead of the budget. Each row opens
 * a panel; a personal server that is connected, its page.
 *
 * Every member has it; an instance admin who is not one does not (`companyWorkerGuard`). Links land
 * on one thing: `#system-…` and `#chat-…` open its panel, `#host-…` one's own host,
 * `?tab=hosts` brings the hosts into view. A sign-in started here returns with `?account=`, said once.
 */
@Component({
  selector: 'app-accounts',
  imports: [
    AddMcpServerDialog,
    BudgetLine,
    ConfirmDialog,
    ErrorState,
    HlmButton,
    ListSkeleton,
    MyAccountPanel,
    MyBudgetPanel,
    MyChatPanel,
    MyHostPanel,
    MyModelKey,
    MySubscriptionsPanel,
    NgIcon,
    NgTemplateOutlet,
    Notice,
    PlacePage,
    RegisterRunnerHostDialog,
    RouterLink,
    ...ROWS,
  ],
  providers: [
    MyChatPreference,
    provideSystemIcons(),
    // gitleaks:allow (icon names)
    provideIcons({
      lucideBadgeDollarSign,
      lucideBrainCircuit,
      lucideKeyRound,
      lucideLaptop,
      lucideX,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id() ?? '';

    <ng-template #row let-r>
      <li
        data-testid="account"
        [attr.data-binding]="r.item.binding"
        [attr.data-system]="r.item.system.id"
      >
        @switch (r.opens) {
          @case ('page') {
            <a
              app-setting
              [name]="r.item.system.name"
              [off]="r.off"
              [routerLink]="['/c', companyId, 'systems', r.item.system.id]"
              [queryParams]="{ tab: 'tools' }"
            >
              <app-tile settingLead [icon]="r.icon" [off]="r.off" />
              <ng-container settingValue>{{ r.note }}</ng-container>
            </a>
          }
          @case ('panel') {
            <button
              app-setting
              type="button"
              [name]="r.item.system.name"
              [off]="r.off"
              (click)="openRow(r)"
            >
              <app-tile
                settingLead
                [icon]="r.icon"
                [off]="r.off"
                [tone]="r.state?.tone === 'human' ? 'human' : undefined"
              />
              <ng-container settingValue>
                @if (r.state; as st) {
                  <app-state data-testid="account-state" [tone]="st.tone">{{
                    st.word
                  }}</app-state>&ngsp;
                }
                {{ r.note }}
              </ng-container>
            </button>
          }
          @default {
            <div app-setting [name]="r.item.system.name" [off]="r.off" [opens]="false">
              <app-tile settingLead [icon]="r.icon" [off]="r.off" />
              <ng-container settingValue>{{ r.note }}</ng-container>
            </div>
          }
        }
      </li>
    </ng-template>

    <ng-template #budgetRows>
      @if (access.hasValue() && budget(); as b) {
        <app-row-group label="Your budget" [heading]="phone() ? '' : 'Your budget'">
          @if (b.notice; as notice) {
            <li class="px-4 py-3 @2xl:px-4.5">
              <app-notice
                role="status"
                data-testid="budget-notice"
                [attr.data-notice]="notice.key"
                [heading]="notice.title"
                [tone]="notice.key === 'pending' ? 'muted' : 'warn'"
              >
                <span class="wrap-anywhere">{{ notice.body }}</span>
                @if (notice.key === 'unconfigured' && admin()) {
                  <a
                    noticeAction
                    hlmBtn
                    variant="outline"
                    size="sm"
                    class="bg-card"
                    [routerLink]="['/c', companyId, 'models']"
                    >Set up models and budgets</a
                  >
                }
              </app-notice>
            </li>
          }
          @if (b.numbers) {
            <li>
              <a
                app-budget-line
                opens
                data-testid="budget"
                [amount]="b.left"
                [note]="b.resets ?? ''"
                [of]="'left of your ' + b.budget"
                [routerLink]="['/c', companyId, 'accounts', 'spend']"
                [spent]="b.share"
              ></a>
            </li>
          }
        </app-row-group>
      } @else if (access.error()) {
        <app-error-state
          class="block p-4"
          heading="Couldn't load your budget"
          [error]="access.error()"
          (retry)="access.reload()"
        />
      } @else {
        <app-list-skeleton class="block p-4" label="Loading your budget" [rows]="1" />
      }
    </ng-template>

    <ng-template #paysRows>
      @if (access.hasValue() && access.value(); as a) {
        <app-row-group heading="Instead of your budget">
          @if (a.canEnterOwnKey || a.keyProvided) {
            <li>
              <button
                app-setting
                type="button"
                icon="lucideKeyRound"
                name="Your model key"
                data-testid="model-key"
                [value]="keyNote(a)"
                (click)="open.set({ panel: 'key' })"
              ></button>
            </li>
          }
          <li>
            <button
              app-setting
              type="button"
              icon="lucideBadgeDollarSign"
              name="Your subscriptions"
              data-testid="subscriptions"
              [value]="subscriptionsNote(a.subscriptions)"
              (click)="open.set({ panel: 'subscriptions' })"
            ></button>
          </li>
        </app-row-group>
        @if (budget(); as b) {
          @if (b.numbers) {
            <app-row-group label="What your budget pays for">
              <li>
                <button
                  app-setting
                  type="button"
                  icon="lucideBrainCircuit"
                  name="What your budget pays for"
                  data-testid="budget-details"
                  [value]="b.modelsNote"
                  (click)="open.set({ panel: 'budget' })"
                ></button>
              </li>
            </app-row-group>
          }
        }
      }
    </ng-template>

    <ng-template #systems>
      <app-sheet class="max-md:not-first:border-t">
        @if (accounts.hasValue()) {
          @if (needs().length) {
            <app-row-group heading="Needs you" tone="human" data-testid="accounts-needs">
              @for (r of needs(); track r.item.system.id) {
                <ng-container
                  [ngTemplateOutlet]="row"
                  [ngTemplateOutletContext]="{ $implicit: r }"
                />
              }
            </app-row-group>
          }
          @if (companyRows().length || !needs().length) {
            <app-row-group heading="You act as" data-testid="accounts-systems">
              @for (r of companyRows(); track r.item.system.id) {
                <ng-container
                  [ngTemplateOutlet]="row"
                  [ngTemplateOutletContext]="{ $implicit: r }"
                />
              } @empty {
                <li
                  class="text-muted-foreground px-4 py-3.5 text-sm text-pretty @2xl:px-4.5"
                  data-testid="systems-empty"
                >
                  No systems yet. Once an Owner or Admin adds the company’s Jira, GitHub or MCP
                  servers, this says whom agents act as on each for you.
                  @if (admin()) {
                    <a
                      class="text-primary font-semibold underline-offset-2 hover:underline"
                      [routerLink]="['/c', companyId, 'systems']"
                      >Add a system</a
                    >
                  }
                </li>
              }
            </app-row-group>
          }
        } @else if (accounts.error()) {
          <app-error-state
            class="block p-4"
            heading="Couldn't load your accounts"
            [error]="accounts.error()"
            (retry)="accounts.reload()"
          />
        } @else {
          <app-list-skeleton class="block p-4" label="Loading your accounts" [rows]="5" />
        }
      </app-sheet>
      @if (chatRows().length) {
        <app-sheet class="max-md:border-t">
          <app-row-group heading="Chats" data-testid="accounts-chats">
            @for (r of chatRows(); track r.item.system.id) {
              <ng-container [ngTemplateOutlet]="row" [ngTemplateOutletContext]="{ $implicit: r }" />
            }
          </app-row-group>
        </app-sheet>
      }
    </ng-template>

    <ng-template #own>
      @if (accounts.hasValue()) {
        <app-sheet class="max-md:border-t">
          <app-row-group heading="Your own MCP servers" data-testid="accounts-personal">
            @if (personalOn()) {
              <button
                groupAction
                hlmBtn
                variant="ghost"
                size="sm"
                type="button"
                class="text-primary -me-2.5 max-md:h-9"
                data-testid="add-mcp-server"
                aria-label="Add your MCP server"
                (click)="open.set({ panel: 'add-server' })"
              >
                Add
              </button>
            } @else {
              <li
                class="text-muted-foreground px-4 py-3.5 text-sm text-pretty @2xl:px-4.5"
                data-testid="personal-off"
              >
                Switched off in this company. Servers you added stay, but agents use them again only
                once an admin switches them on.
              </li>
            }
            @for (r of personalRows(); track r.item.system.id) {
              <ng-container [ngTemplateOutlet]="row" [ngTemplateOutletContext]="{ $implicit: r }" />
            } @empty {
              @if (personalOn()) {
                <li
                  class="text-muted-foreground px-4 py-3.5 text-sm text-pretty @2xl:px-4.5"
                  data-testid="personal-empty"
                >
                  None yet. Add the address of one you use, and agents can call its tools as you, in
                  your own conversations.
                </li>
              }
            }
          </app-row-group>
        </app-sheet>
      }
      <app-sheet class="outline-none max-md:border-t" id="hosts" tabindex="-1">
        <app-row-group heading="Your runner hosts" data-testid="accounts-hosts">
          <button
            groupAction
            hlmBtn
            variant="ghost"
            size="sm"
            type="button"
            class="text-primary -me-2.5 max-md:h-9"
            data-testid="open-register-host"
            aria-label="Add your runner host"
            (click)="open.set({ panel: 'add-host' })"
          >
            Add
          </button>
          @if (hosts.firstLoad()) {
            <li><app-list-skeleton class="block p-4" label="Loading your hosts" [rows]="1" /></li>
          } @else if (hosts.failed()) {
            <li>
              <app-error-state
                class="block p-4"
                heading="Couldn't load your runner hosts"
                [error]="hosts.error()"
                (retry)="hosts.retry()"
              />
            </li>
          } @else {
            @for (h of hostRows(); track h.host.id) {
              <li [attr.data-host]="h.host.name">
                <button
                  app-setting
                  type="button"
                  [name]="h.host.name"
                  [off]="!h.host.online"
                  [attr.data-testid]="'host-row-' + h.host.name"
                  (click)="open.set({ panel: 'host', id: h.host.id })"
                >
                  <app-tile
                    settingLead
                    icon="lucideLaptop"
                    [off]="!h.host.online"
                    [tone]="h.state.tone === 'human' ? 'human' : undefined"
                  />
                  <ng-container settingValue>
                    <app-state [tone]="h.state.tone">{{ h.state.word }}</app-state>&ngsp;{{
                      h.state.text
                    }}
                  </ng-container>
                </button>
              </li>
            } @empty {
              <li
                class="text-muted-foreground px-4 py-3.5 text-sm text-pretty @2xl:px-4.5"
                data-testid="hosts-empty"
              >
                None yet. A machine of yours with Docker can run your own conversations, and your
                Claude or ChatGPT subscription on it can pay for them.
              </li>
            }
          }
        </app-row-group>
      </app-sheet>
    </ng-template>

    <app-place-page id="you">
      @if (backText(); as outcome) {
        <app-notice
          class="max-md:mx-4 max-md:my-3.5"
          data-testid="sign-in-result"
          [attr.data-connected]="outcome.ok"
          [attr.role]="outcome.ok ? 'status' : 'alert'"
          [tone]="outcome.ok ? 'good' : 'warn'"
        >
          {{ outcome.text }}
          <button
            noticeAction
            hlmBtn
            variant="ghost"
            size="icon-sm"
            type="button"
            class="-my-1 -me-1.5"
            aria-label="Dismiss"
            title="Dismiss"
            (click)="back.dismiss()"
          >
            <ng-icon name="lucideX" aria-hidden="true" />
          </button>
        </app-notice>
      }
      @if (columns()) {
        <div class="grid grid-cols-[minmax(0,1fr)_25rem] items-start gap-4">
          <div class="flex min-w-0 flex-col gap-4">
            <ng-container [ngTemplateOutlet]="systems" />
          </div>
          <div class="flex min-w-0 flex-col gap-4">
            <app-sheet>
              <ng-container [ngTemplateOutlet]="budgetRows" />
              <ng-container [ngTemplateOutlet]="paysRows" />
            </app-sheet>
            <ng-container [ngTemplateOutlet]="own" />
          </div>
        </div>
      } @else {
        <app-sheet class="max-md:not-first:border-t">
          <ng-container [ngTemplateOutlet]="budgetRows" />
        </app-sheet>
        <ng-container [ngTemplateOutlet]="systems" />
        <ng-container [ngTemplateOutlet]="own" />
        @if (access.hasValue()) {
          <app-sheet class="max-md:border-t">
            <ng-container [ngTemplateOutlet]="paysRows" />
          </app-sheet>
        }
      }
    </app-place-page>

    <app-my-account-panel
      [companyId]="companyId"
      [item]="openAccount()"
      [signingIn]="signingIn()"
      (closed)="close('account')"
      (connected)="onConnected($event)"
      (disconnect)="askDisconnect($event)"
      (signIn)="signIn($event)"
    />
    <app-my-chat-panel
      [item]="openChat()"
      [signingIn]="signingIn()"
      (closed)="close('chat')"
      (signIn)="signIn($event)"
      (unlink)="askUnlink($event)"
    />
    <app-my-host-panel
      [capacity]="capacity"
      [companyId]="companyId"
      [host]="openHost()"
      (closed)="close('host')"
      (removed)="onHostRemoved($event)"
    />
    @if (access.hasValue() && access.value(); as a) {
      <app-my-model-key
        [access]="a"
        [companyId]="companyId"
        [open]="open()?.panel === 'key'"
        (changed)="access.set($event)"
        (openChange)="$event || close('key')"
      />
      <app-my-budget-panel
        [access]="a"
        [open]="open()?.panel === 'budget'"
        (openChange)="$event || close('budget')"
      />
      <app-my-subscriptions-panel
        [open]="open()?.panel === 'subscriptions'"
        [subscriptions]="a.subscriptions"
        (addHost)="open.set({ panel: 'add-host' })"
        (openChange)="$event || close('subscriptions')"
        (openHost)="open.set({ panel: 'host', id: $event })"
      />
    }
    @if (companyId) {
      <app-add-mcp-server-dialog
        [companyId]="companyId"
        [open]="open()?.panel === 'add-server'"
        (created)="onServerAdded($event)"
        (openChange)="$event || close('add-server')"
      />
      <app-register-runner-host-dialog
        scope="PERSONAL"
        [companyId]="companyId"
        [open]="open()?.panel === 'add-host'"
        (openChange)="$event || close('add-host')"
        (registered)="hosts.refresh()"
      />
    }

    <app-confirm-dialog
      confirmLabel="Disconnect"
      confirmTestId="confirm-disconnect"
      errorTestId="disconnect-error"
      [busy]="disconnecting.busy()"
      [error]="disconnecting.error()"
      [heading]="'Disconnect ' + disconnecting.subject()?.system?.name + '?'"
      [open]="disconnecting.open()"
      (confirm)="confirmDisconnect()"
      (closed)="disconnecting.close()"
    >
      @if (disconnecting.subject(); as item) {
        @if (item.account?.kind === 'OAUTH') {
          Tinfirm deletes your sign-in, and revokes it at {{ item.system.name }} where it can.
        } @else {
          Tinfirm deletes your token.
        }
        @if (item.binding !== 'NOT_NEEDED') {
          Conversations that act as you in {{ item.system.name }} wait until you connect again.
          @if (item.grants.length) {
            New ones act through your group instead.
          }
        }
        What they wrote stays.
      }
    </app-confirm-dialog>

    <app-confirm-dialog
      confirmLabel="Unlink"
      confirmTestId="confirm-chat-unlink"
      [busy]="unlinking.busy()"
      [error]="unlinking.error()"
      [heading]="'Unlink ' + unlinking.subject()?.system?.name + '?'"
      [open]="unlinking.open()"
      (confirm)="confirmUnlink()"
      (closed)="unlinking.close()"
    >
      The bot refuses your direct messages until you link again{{
        unlinking.subject()?.account?.kind === 'OAUTH'
          ? ', and agents no longer read Slack as you.'
          : '.'
      }}
      Your direct-message conversations stay, readable here. If you did not link it yourself, unlink
      it now.
    </app-confirm-dialog>
  `,
})
export class Accounts {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly browser = inject(BrowserNavigation);
  private readonly notify = inject(Notify);
  private readonly preference = inject(MyChatPreference);
  protected readonly current = inject(CurrentCompany);

  /** From the `tab` query parameter, of when the page had tabs: `hosts` leads to the hosts. */
  readonly tab = input<string | undefined>();

  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly columns = mediaQuery(WIDE_SCREEN);
  protected readonly admin = computed(() => managesCompany(this.current.access()));
  protected readonly keyNote = modelKeyNote;
  protected readonly subscriptionsNote = subscriptionsNote;

  protected readonly accounts = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(listMyAccounts, { companyId }),
  });
  private readonly settings = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getSystemSettings, { companyId }),
  });
  protected readonly access = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getMyModelAccess, { companyId }),
  });
  protected readonly budget = computed(() =>
    this.access.hasValue() ? budgetView(this.access.value()) : null,
  );
  /** Whether the company lets members add their own MCP servers; the server decides again. */
  protected readonly personalOn = computed(() =>
    this.settings.hasValue() ? this.settings.value().personalMcpServers : true,
  );

  // --- The systems ------------------------------------------------------------------------------

  private readonly items = computed<readonly MyAccount[]>(() =>
    this.accounts.hasValue() ? this.accounts.value().items : [],
  );
  /**
   * Every system that has a row: not a webhook's or a feed's, which hold no one's account
   * (`systemKind().accounts`). A chat is a link made from the chat, in place of an account
   * (package 5a).
   */
  private readonly rows = computed<readonly Row[]>(() =>
    this.items().flatMap((item): Row[] => {
      const { kind, personal } = item.system;
      const icon = SYSTEM_KIND_ICONS[kind];
      if (isChatKind(kind)) {
        const view = chatLinkView(item);
        return [
          {
            item,
            part: 'chat',
            icon,
            state: view.linked ? { tone: view.tone, word: view.word } : null,
            note: view.linked
              ? this.preference.note()
              : 'Not linked. It takes one message to the bot',
            off: !view.linked,
            opens: 'panel',
          },
        ];
      }
      if (!personal && !systemKind(kind).accounts) return [];
      const view = myAccountView(item);
      // Without an account nothing can be done about one that needs none or is switched off.
      const idle = !view.connect && !item.account;
      const ready = idle || view.connect === 'replace';
      const opens = personal ? (ready ? 'page' : 'panel') : idle ? null : 'panel';
      return [
        {
          item,
          part: personal ? 'personal' : 'company',
          icon,
          state: view.state,
          note: view.note,
          off: view.off,
          opens,
        },
      ];
    }),
  );
  /** What waits for the reader, whichever part it belongs to. */
  protected readonly needs = computed(() =>
    this.rows().filter((row) => row.state?.tone === 'human'),
  );
  protected readonly companyRows = computed(() => this.part('company'));
  protected readonly chatRows = computed(() => this.part('chat'));
  protected readonly personalRows = computed(() => this.part('personal'));

  private part(part: Row['part']): readonly Row[] {
    return this.rows().filter((row) => row.part === part && row.state?.tone !== 'human');
  }

  // --- Your runner hosts ------------------------------------------------------------------------

  /** The reader's hosts and, for OWNER and ADMIN, the company's; this page shows the personal ones. */
  protected readonly hosts = pagedResource<RunnerHost, string>({
    params: () => this.current.id(),
    load: async (companyId) => ({
      items: await loadAll((cursor) =>
        this.api.invoke(listRunnerHosts, { companyId, limit: 100, cursor }),
      ),
    }),
  });
  protected readonly capacity = new HostCapacity(this.hosts, CAPACITY_ERRORS);
  protected readonly hostRows = computed(() =>
    this.hosts
      .items()
      .filter((host) => host.scope === 'PERSONAL')
      .map((host) => ({ host, state: hostState(host) })),
  );

  protected onHostRemoved(hostId: string): void {
    this.hosts.update((items) => items.filter((h) => h.id !== hostId));
  }

  // --- The panels -------------------------------------------------------------------------------

  protected readonly open = signal<Open | null>(null);

  private readonly openId = (panel: 'account' | 'chat' | 'host') => {
    const open = this.open();
    return open?.panel === panel ? open.id : null;
  };
  private readonly itemOf = (id: string | null) =>
    this.items().find((item) => item.system.id === id) ?? null;
  protected readonly openAccount = computed(() => this.itemOf(this.openId('account')));
  protected readonly openChat = computed(() => this.itemOf(this.openId('chat')));
  protected readonly openHost = computed(
    () => this.hostRows().find((h) => h.host.id === this.openId('host'))?.host ?? null,
  );

  protected openRow(row: Row): void {
    this.open.set({ panel: row.part === 'chat' ? 'chat' : 'account', id: row.item.system.id });
  }

  /** A panel was closed: nothing is open, unless another one opened in its place. */
  protected close(panel: Open['panel']): void {
    if (this.open()?.panel === panel) this.open.set(null);
  }

  constructor() {
    effect(() => {
      const linked = this.items().some((item) => isChatKind(item.system.kind) && !!item.account);
      untracked(() => this.preference.watched.set(linked));
    });
    // Online, last seen, runs at work and a confirmed limit change on their own.
    pollWhileVisible(() => {
      if (!this.hosts.firstLoad()) this.hosts.refresh();
    }, 10_000);

    // A link to one thing, from a conversation, the inbox or a queued run, opens it, once.
    const fragment = toSignal(inject(ActivatedRoute).fragment);
    let followed: string | null = null;
    effect(() => {
      const at = fragment() ?? '';
      const [, what, id] = /^(system|chat|host)-(.+)$/.exec(at) ?? [];
      if (!id || at === followed) return;
      if (what === 'host') {
        if (!this.hostRows().some((h) => h.host.id === id)) return;
        followed = at;
        untracked(() => this.open.set({ panel: 'host', id }));
      } else {
        const row = this.rows().find((r) => r.item.system.id === id);
        if (!row) return;
        followed = at;
        untracked(() => this.openRow(row));
      }
    });
    const doc = inject(DOCUMENT);
    const injector = inject(Injector);
    let shown = false;
    effect(() => {
      // The hosts stand under the systems: they keep their place once both are read.
      if (shown || this.tab() !== 'hosts') return;
      if (this.hosts.firstLoad() || (!this.accounts.hasValue() && !this.accounts.error())) return;
      shown = true;
      afterNextRender(() => bringIntoView(doc, 'hosts'), { injector });
    });
  }

  // --- Sign in with the system's app -----------------------------------------------------------

  protected readonly signingIn = signal<string | null>(null);

  protected async signIn(item: MyAccount): Promise<void> {
    const companyId = this.current.id();
    if (!companyId || this.signingIn()) return;
    this.signingIn.set(item.system.id);
    try {
      const start = await this.api.invoke(startMyAccountSignIn, {
        companyId,
        systemId: item.system.id,
        body: { returnTo: signInReturnTo(this.router) },
      });
      this.browser.assign(start.authorizationUrl);
    } catch (error) {
      this.notify.error(
        `Couldn’t sign in to ${item.system.name}`,
        new Error(accountProblemMessage(error, item.system.name)),
      );
      this.signingIn.set(null);
    }
  }

  /** Back from a sign-in this page started: what happened, said once. */
  protected readonly back = signInReturn();
  protected readonly backText = computed(() => {
    const result = this.back.result();
    if (!result) return null;
    if (!result.connected) return { ok: false, text: result.message };
    const item = this.itemOf(result.systemId);
    if (!item) return { ok: true, text: result.message };
    const login = item.account?.login;
    return {
      ok: true,
      text: `${item.system.name} is connected. Agents act there as you${login ? `: ${login}` : ''}.`,
    };
  });

  // --- Connect with a token, disconnect, unlink --------------------------------------------------

  protected onConnected(account: Account): void {
    const item = this.itemOf(account.systemId);
    this.close('account');
    if (!item) return;
    // One's own account that works binds first (CONVENTIONS §15.3); the list read again says
    // the rest, such as a grant one no longer acts through.
    this.replace({ ...item, account, binding: 'OWN' });
    this.accounts.reload();
    this.notify.success(
      `${item.system.name} is connected`,
      account.login ? `Agents act there as you: ${account.login}.` : undefined,
    );
  }

  protected readonly disconnecting = new Confirmation<MyAccount>();

  protected askDisconnect(item: MyAccount): void {
    this.close('account');
    this.disconnecting.ask(item);
  }

  protected async confirmDisconnect(): Promise<void> {
    const item = await this.disconnecting.run((item) => this.deleteAccount(item));
    if (!item) return;
    // Without one's own, a conversation acts through the grant, chooses among several, or asks
    // to connect (CONVENTIONS §15.3); the list read again confirms it.
    const grants = item.grants.length;
    const silent = item.binding === 'NOT_NEEDED' || item.binding === 'UNAVAILABLE';
    this.replace({
      ...item,
      account: null,
      binding: silent
        ? item.binding
        : grants === 0
          ? 'CONNECT'
          : grants === 1
            ? 'GRANTED'
            : 'CHOOSE',
    });
    this.accounts.reload();
    this.notify.success(`${item.system.name} is disconnected`);
  }

  protected readonly unlinking = new Confirmation<MyAccount>();

  protected askUnlink(item: MyAccount): void {
    this.close('chat');
    this.unlinking.ask(item);
  }

  protected async confirmUnlink(): Promise<void> {
    const item = await this.unlinking.run((item) => this.deleteAccount(item));
    if (!item) return;
    this.replace({ ...item, account: null, binding: 'CONNECT' });
    this.accounts.reload();
    this.notify.success(`${item.system.name} is unlinked`);
  }

  private deleteAccount(item: MyAccount): Promise<void> {
    return this.api.invoke(disconnectMyAccount, {
      companyId: this.current.id()!,
      systemId: item.system.id,
    });
  }

  private replace(item: MyAccount): void {
    this.accounts.update((list) =>
      list
        ? { ...list, items: list.items.map((i) => (i.system.id === item.system.id ? item : i)) }
        : list,
    );
  }

  // --- Your own MCP server -------------------------------------------------------------------

  protected async onServerAdded(system: ExternalSystem): Promise<void> {
    // One that needs no account came with its tools, and what each does is asked next.
    this.notify.success(
      `${system.name} is added`,
      system.accountsRequired
        ? 'Only you see it. Connect your account on it: Tinfirm then reads its tools by itself.'
        : 'Only you see it, and it needs no account. Say here what each of its tools does.',
    );
    await this.router.navigate(['/c', this.current.id(), 'systems', system.id], {
      queryParams: { tab: 'tools' },
    });
  }
}
