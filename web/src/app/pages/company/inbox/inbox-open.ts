import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight, lucideLogIn } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  disconnectMyAccount,
  getDecision,
  startSystemCredentialSignInAgain,
  updateSystemCredential,
} from '../../../api/generated/functions';
import type { ConversationBinding, Decision, InboxItem } from '../../../api/generated/models';
import { problemMessage, toProblem } from '../../../api/problem';
import { BrowserNavigation } from '../../../core/browser-navigation';
import { BindingCard } from '../../../shared/binding-card';
import { DecisionCard } from '../../../shared/decision-card';
import { Tile } from '../../../shared/place/tile';
import { ShadowBadge } from '../../../shared/shadow-badge';
import { signInReturnTo } from '../../../shared/sign-in-result';
import { CREDENTIAL_MESSAGES } from '../systems/credential-labels';
import { inboxLine } from './inbox-line';
import {
  boundView,
  decidedView,
  enabledView,
  type InboxDoneView,
  type InboxReader,
  inboxRowView,
  sinceText,
  takenBackView,
  unlinkLabel,
} from './inbox-words';
import { TriggerVersion } from './trigger-version';

/** The foot of an open item, as `DecisionCard` draws its own: at a phone's thumb, its main action last. */
const FOOT =
  'bg-card sticky bottom-0 mt-auto flex flex-wrap items-center gap-2.5 border-t px-4 pt-3 pb-4 max-md:[&>*]:h-[46px] max-md:[&>*]:flex-auto md:justify-end md:px-5 md:py-3';

/**
 * An item of the inbox, opened (plan §5, ADR-0146): beside the list on a wide screen, over it on a
 * smaller one. A question or an approval is answered here (`DecisionCard`), an account connected
 * (`BindingCard`), a system's credential signed in or enabled again; a notice says all it has to
 * say, with what the reader can do about it. Of a call that needs two approvers in a conversation
 * the reader may not read, it names the tool alone, and "Show the call" reads it, which the server
 * records and shows to the conversation's person (ADR-0124). Acted on, it emits what its row
 * collapses to.
 *
 * The page makes one for each item, so that nothing written for one is sent with another.
 */
@Component({
  selector: 'app-inbox-open',
  imports: [
    BindingCard,
    DecisionCard,
    HlmButton,
    HlmSpinner,
    NgIcon,
    RouterLink,
    ShadowBadge,
    Tile,
    TriggerVersion,
  ],
  providers: [provideIcons({ lucideChevronRight, lucideLogIn })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-h-full flex-col text-[0.9375rem] leading-[1.45]',
    'data-testid': 'inbox-open',
    '[attr.data-kind]': 'item().kind',
    '[attr.data-decision-id]': 'decision()?.id ?? null',
  },
  template: `
    @let i = item();
    @let v = view();
    @let l = line();
    @let c = l.conversation;
    @if (!beside() && l.agent) {
      <!-- Beside the list the head of the page says it. -->
      <div class="flex items-center gap-3 px-4 pt-0.5 pb-3.5 md:px-5">
        <app-tile [agent]="l.agent" />
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="truncate leading-5 font-semibold">{{ l.agent }}</span>
          <span class="text-muted-foreground truncate text-[0.8125rem] leading-[1.125rem]">
            @if (c) {
              <a
                class="hover:text-foreground focus-visible:ring-ring/50 rounded-sm font-mono text-xs underline underline-offset-2 outline-none focus-visible:ring-3"
                data-testid="inbox-open-conversation"
                [attr.aria-label]="'Open the conversation ' + c.key"
                [routerLink]="['/c', companyId(), 'conversations', c.id]"
                >{{ c.key }}</a
              >
              ·
            }
            {{ since() }}</span
          >
        </span>
        @if (c?.shadow) {
          <app-shadow-badge />
        }
      </div>
    }

    @if (decision(); as d) {
      @if (d.contentWithheld) {
        <div [class]="body">
          <h2 [class]="heading">{{ l.title }}</h2>
          <p class="text-muted-foreground text-pretty" data-testid="inbox-unread-hint">
            {{ v.body ? v.body + '. ' : '' }}Showing it is recorded: the person who started the
            conversation sees that you read it.
          </p>
          @if (error(); as message) {
            <p class="text-destructive text-sm" role="alert" data-testid="inbox-open-error">
              {{ message }}
            </p>
          }
        </div>
        <div [class]="foot">
          <button
            hlmBtn
            type="button"
            data-testid="inbox-show-call"
            [disabled]="!!busy()"
            (click)="readCall(d)"
          >
            @if (busy()) {
              <hlm-spinner class="size-3.5" aria-hidden="true" />
            }
            Show the call
          </button>
        </div>
      } @else {
        <app-decision-card
          class="flex flex-auto flex-col"
          appearance="inline"
          [decision]="d"
          [companyId]="companyId()"
          [agentEditable]="agentEditable()"
          (decided)="onDecided($event)"
          (outdated)="changed.emit()"
        >
          @if (later() && beside()) {
            <button
              hlmBtn
              variant="ghost"
              type="button"
              decisionFoot
              data-testid="inbox-later"
              (click)="skipped.emit()"
            >
              Later
            </button>
          }
          @if (!beside() && c && d.kind === 'QUESTION') {
            <a
              hlmBtn
              variant="outline"
              decisionFoot
              [routerLink]="['/c', companyId(), 'conversations', c.id]"
              >Open the conversation</a
            >
          }
        </app-decision-card>
      }
    } @else {
      <div [class]="body">
        @if (binding(); as b) {
          <app-binding-card
            appearance="inline"
            [binding]="b"
            [companyId]="companyId()"
            [conversationId]="i.conversation?.id ?? ''"
            [agentName]="l.agent ?? 'The agent'"
            [agentId]="i.conversation?.agentId ?? null"
            [signInAvailable]="signInAvailable()"
            (changed)="onBound($event)"
            (outdated)="changed.emit()"
          />
        } @else {
          @if (!beside()) {
            <h2 [class]="heading">{{ l.title }}</h2>
          }
          @if (i.trigger; as t) {
            <app-trigger-version
              [triggerId]="t.triggerId"
              [companyId]="companyId()"
              [words]="v.body ?? ''"
              (changed)="changed.emit()"
            />
          } @else if (v.body; as text) {
            <!-- An agent's words are never markup (ADR-0133): plain text, its lines kept. -->
            <p
              class="break-words whitespace-pre-line"
              data-testid="inbox-open-text"
              [class.text-pretty]="!i.notification"
            >
              {{ text }}
            </p>
          }
        }
        @if (unlinked()) {
          <p class="text-success font-semibold" role="status">Unlinked</p>
        }
        @if (error(); as message) {
          <p class="text-destructive text-sm" role="alert" data-testid="inbox-open-error">
            {{ message }}
          </p>
        }
      </div>
      @if (hasFoot()) {
        <div [class]="foot" data-testid="inbox-open-foot">
          @if (dismissible()) {
            <button
              hlmBtn
              variant="outline"
              type="button"
              data-testid="inbox-open-dismiss"
              (click)="dismiss.emit()"
            >
              Dismiss
            </button>
          }
          @if (v.action === 'unlink' && !unlinked()) {
            <button
              hlmBtn
              variant="outline"
              type="button"
              data-testid="inbox-chat-unlink"
              [attr.aria-label]="unlinkName()"
              [disabled]="!!busy()"
              (click)="unlink()"
            >
              @if (busy()) {
                <hlm-spinner class="size-3.5" aria-hidden="true" />
              }
              Unlink
            </button>
          }
          @if (leads(); as link) {
            <a
              hlmBtn
              data-testid="inbox-open-link"
              [variant]="v.action ? 'outline' : 'default'"
              [routerLink]="['/c', companyId()].concat(link.commands)"
              [queryParams]="link.queryParams"
              [fragment]="link.fragment"
              >{{ link.label }}</a
            >
          }
          @if (v.action === 'sign-in' || v.action === 'enable') {
            <button
              hlmBtn
              type="button"
              [attr.data-testid]="'inbox-' + v.action"
              [disabled]="!!busy()"
              (click)="v.action === 'enable' ? enable() : signInAgain()"
            >
              @if (busy()) {
                <hlm-spinner class="size-3.5" aria-hidden="true" />
              } @else if (v.action === 'sign-in') {
                <ng-icon name="lucideLogIn" aria-hidden="true" />
              }
              {{ v.action === 'enable' ? 'Enable it' : 'Sign in again' }}
            </button>
          }
        </div>
      }
    }
  `,
})
export class InboxOpen {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly navigation = inject(BrowserNavigation);

  readonly item = input.required<InboxItem>();
  readonly companyId = input.required<string>();
  readonly reader = input<InboxReader>({ admin: false, owner: false });
  /** It stands beside the list, under a head of its own, rather than in a panel over it. */
  readonly beside = input(false);
  /** Whether another item waits, which "Later" goes on to. */
  readonly later = input(false);
  /** Whether the reader may edit the agent (`Agent.editableByMe`): "for good" needs it. */
  readonly agentEditable = input(false);
  /** A binding's Connect card, as the page made it with the reader's accounts. */
  readonly binding = input<ConversationBinding | null>(null);
  readonly signInAvailable = input(false);

  /** Settled here, with what its row collapses to. */
  readonly done = output<InboxDoneView>();
  /** Settled elsewhere or changed: the page reads the inbox again. */
  readonly changed = output<void>();
  readonly dismiss = output<void>();
  readonly skipped = output<void>();

  protected readonly foot = FOOT;
  protected readonly body =
    'mx-auto flex w-full max-w-[42.5rem] flex-auto flex-col gap-3.5 px-4 pb-5 md:px-5';
  protected readonly heading = 'text-[1.0625rem] leading-6 font-bold text-pretty break-words';

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly unlinked = signal(false);

  protected readonly view = computed(() => inboxRowView(this.item(), this.reader()));
  protected readonly line = computed(() => inboxLine(this.item(), this.reader()));
  protected readonly since = computed(() => sinceText(this.item()));
  /** A call the reader approved and may take back (`APPROVAL_GIVEN`): it does not need them. */
  private readonly given = computed(() => this.item().kind === 'APPROVAL_GIVEN');
  protected readonly decision = computed<Decision | null>(() => {
    const d =
      this.item().kind === 'DECISION' || this.given() ? (this.item().decision ?? null) : null;
    const read = this.callRead();
    // Its content does not change; everything else is the inbox's, which the page reads again.
    return d?.contentWithheld && read?.id === d.id
      ? {
          ...d,
          subject: read.subject,
          reason: read.reason,
          warning: read.warning,
          contentWithheld: false,
        }
      : d;
  });
  /**
   * The call of a decision whose content the inbox keeps back (`contentWithheld`, ADR-0124), once
   * the reader asked to see it: the server records that read and shows it to the conversation's
   * person, so it is read on their click only, once.
   */
  private readonly callRead = signal<Decision | null>(null);

  protected readonly dismissible = computed(
    () => !!this.item().dismissible && !!this.item().noticeKey,
  );
  /** Where it is dealt with: a page, or the conversation of a message, which the head links too. */
  protected readonly leads = computed(() => {
    const { link } = this.view();
    if (!this.item().conversation) return link;
    return this.item().notification && !this.beside() && link
      ? { ...link, label: 'Open the conversation' }
      : null;
  });
  protected readonly hasFoot = computed(
    () => this.dismissible() || !!this.leads() || !!this.view().action,
  );
  /** Whom Unlink unlinks, for a screen reader: the chat user by name and id, where known. */
  protected readonly unlinkName = computed(() => unlinkLabel(this.item()));

  protected onDecided(decision: Decision): void {
    // From the reader's own approval, the one thing the card sends is its take-back.
    this.done.emit(this.given() ? takenBackView(decision) : decidedView(decision));
  }

  protected onBound(binding: ConversationBinding): void {
    if (binding.state === 'BOUND') this.done.emit(boundView(this.item(), binding));
    else this.changed.emit();
  }

  /** Reads a call the inbox keeps back, which the server records. */
  protected readCall(d: Decision): Promise<void> {
    return this.act(
      async () => {
        this.callRead.set(
          await this.api.invoke(getDecision, { companyId: this.companyId(), decisionId: d.id }),
        );
      },
      { 'status:404': 'You are no longer asked to approve this call.' },
    );
  }

  /** Signs a system's credential in again at the system (ADR-0072), coming back to the inbox. */
  protected signInAgain(): Promise<void> {
    const { account } = this.item();
    return this.act(
      async () => {
        const { authorizationUrl } = await this.api.invoke(startSystemCredentialSignInAgain, {
          companyId: this.companyId(),
          systemId: account!.systemId,
          credentialId: account!.credential!.id,
          body: { returnTo: signInReturnTo(this.router) },
        });
        this.navigation.assign(authorizationUrl);
      },
      {
        OAUTH_NOT_AVAILABLE: `${account?.systemName ?? 'The system'} has no sign-in app: store a new token for the account on its page.`,
        BOT_ACCOUNT_IN_USE:
          'This is the chat system’s bot: replace its token under Setup, on its page.',
      },
    );
  }

  /** Enables a disabled credential again (ADR-0072): what waited on it goes on. */
  protected enable(): Promise<void> {
    const { account } = this.item();
    return this.act(async () => {
      await this.api.invoke(updateSystemCredential, {
        companyId: this.companyId(),
        systemId: account!.systemId,
        credentialId: account!.credential!.id,
        body: { enabled: true },
      });
      this.done.emit(enabledView(this.item()));
    }, CREDENTIAL_MESSAGES);
  }

  /** Unlinks the chat account linked to the reader (`DELETE /me/accounts/{systemId}`). */
  protected unlink(): Promise<void> {
    return this.act(async () => {
      const systemId = this.item().chat!.unlinkSystemId!;
      await this.api.invoke(disconnectMyAccount, { companyId: this.companyId(), systemId });
      this.unlinked.set(true);
      this.changed.emit();
    });
  }

  /** One request at a time, with why it failed; gone meanwhile, the page reads the inbox again. */
  private async act(send: () => Promise<void>, messages?: Record<string, string>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await send();
    } catch (error) {
      this.error.set(problemMessage(error, messages));
      if (toProblem(error).status === 404) this.changed.emit();
    } finally {
      this.busy.set(false);
    }
  }
}
