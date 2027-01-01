import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import { lucideMessagesSquare } from '@ng-icons/lucide';
import { Api } from '../../api/generated/api';
import { confirmChatLink, readChatLink } from '../../api/generated/functions';
import type { ChatLink } from '../../api/generated/models';
import { problemMessage, toProblem } from '../../api/problem';
import { Session } from '../../core/session';
import { Notice } from '../../shared/place/notice';
import { Tile } from '../../shared/place/tile';
import { formatClock, formatRelative } from '../../shared/time';
import { LinkConfirmation } from './link-confirmation';
import { LinkPage } from './link-page';
import { chatLink } from './chat-link-token';

/** "Slack", "Teams". */
function platformOf(link: Pick<ChatLink, 'systemKind'>): string {
  return link.systemKind === 'TEAMS' ? 'Teams' : 'Slack';
}

/** Why a link cannot be confirmed, in the words of this page: a heading and what to do. */
export function linkRefusal(error: unknown): { heading: string; text: string } {
  const problem = toProblem(error);
  switch (problem.code) {
    case 'CHAT_LINK_EXPIRED':
      return {
        heading: 'This link has expired',
        text: 'A link works for 10 minutes. Send the Tinfirm bot a direct message again, and it sends you a new one.',
      };
    case 'CHAT_LINK_USED':
      return {
        heading: 'This link was already used',
        text: 'A link works once. If your chat account is not linked yet, send the Tinfirm bot a direct message again for a new one.',
      };
    case 'IDENTITY_IN_USE':
      return {
        heading: 'This chat user is someone else’s',
        text: 'Another member of this company is linked to this chat user. Nothing was linked; the link is used up.',
      };
    case 'ALREADY_LINKED':
      return {
        heading: 'You are linked to another chat user',
        text: 'Your account is already linked to another user of this chat. Unlink it under Accounts, then ask the bot for a new link. Nothing was linked; this link is used up.',
      };
    default:
      if (problem.status === 404) {
        return {
          heading: 'This link is not for this account',
          text: 'It is unknown, for another company, or you are not a member of the company it links to. Check that you are signed in as yourself.',
        };
      }
      return { heading: 'Couldn’t check this link', text: problemMessage(error) };
  }
}

/** What the page asks: whom it links, by what the chat user cannot choose (package 5, §5.4). */
export interface LinkQuestion {
  /**
   * Who the platform says the chat user is now, as the server asked it when the page loaded
   * (security review of 2026-10-27, L3): Slack's real name, or the Entra name on Teams. Their id
   * where it could not be asked.
   */
  readonly name: string;
  /** What nobody can choose: the id, the workspace and the system. */
  readonly who: string;
  readonly as: string;
  readonly when: string;
  /** What proves nothing, or could not be asked. */
  readonly doubts: readonly string[];
  readonly waiting: string | null;
}

export function linkQuestion(link: ChatLink, email: string, now: Date = new Date()): LinkQuestion {
  const platform = platformOf(link);
  const user = `${platform} user ${link.chatUserId}`;
  const named = link.platformChecked ? link.platformName : null;
  const workspace = link.workspaceName
    ? `workspace ${link.workspaceName}${link.workspaceId ? ` (${link.workspaceId})` : ''}`
    : link.workspaceId
      ? `workspace ${link.workspaceId}`
      : null;
  const asked = new Date(link.requestedAt);
  return {
    name: named ?? user,
    who: [named ? user : null, workspace, `on ${link.systemName}`].filter((p) => p).join(', '),
    as: `Agents then answer you in ${platform} as they do here, with the accounts and the budget of ${email}.`,
    when: `The link was asked for at ${formatClock(asked, now)}, ${formatRelative(asked, now)}.`,
    doubts: [
      ...(named ? [] : [`Tinfirm could not ask ${platform} who this user is just now.`]),
      ...(link.displayName
        ? [`Its display name, ${link.displayName}, is one anyone can set.`]
        : []),
    ],
    waiting: waitingMessages(link.waitingMessages ?? 0),
  };
}

/** The messages that waited for the link: never sent on confirmation, to send again. */
export function waitingMessages(count: number): string | null {
  if (count <= 0) return null;
  const which = count === 1 ? 'The message' : `The ${count} messages`;
  return `${which} this user wrote before linking will not be sent: send ${count === 1 ? 'it' : 'them'} again to the bot once linked.`;
}

/**
 * The chat sign-in link (package 5, §5.4; the security review of 2026-10-12, row 5):
 * `/link/{companyId}#{token}`, which the bot sends an unlinked member in a direct message. After
 * the Tinfirm sign-in, it names what it links by what the chat user cannot choose (their id, the
 * workspace, when they asked) and by who the platform says they are now (Slack's real name and
 * picture, the Entra name on Teams, read by the server as the page loads), warns that the display
 * name proves nothing, says who reads such conversations (row 18), and links on the person's
 * confirmation only. The messages that waited for the link are not sent once it is confirmed
 * (security review of 2026-10-27, L3): the page and the bot ask to send them again. Both sides are
 * told: the bot writes "Linked to …" in the direct message, and the person's inbox keeps the link
 * with its unlink for 7 days.
 */
@Component({
  selector: 'app-chat-link',
  imports: [RouterLink, LinkPage, Notice, Tile],
  providers: [provideIcons({ lucideMessagesSquare })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-link-page
      [companyId]="companyId()"
      [link]="link"
      [app]="platform()"
      label="Link your chat account"
      [refusal]="refusal()"
      incomplete="Open it again from the Tinfirm bot’s direct message, in the same browser tab you sign in with."
      (confirm)="link.confirm()"
    >
      @if (link.linked(); as done) {
        <div linked class="flex flex-col gap-2.5">
          <p class="text-[0.9375rem] leading-[1.375rem] text-pretty">
            Go back to {{ platform() }} and write to the bot. What you wrote before was not sent:
            send it again.
          </p>
          <p class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty">
            The bot says so too. Your inbox keeps this for 7 days with an Unlink, and it stays among
            <a
              class="text-foreground focus-visible:ring-ring/50 rounded-sm underline underline-offset-2 outline-none focus-visible:ring-3"
              data-testid="link-accounts"
              [routerLink]="['/c', companyId(), 'accounts']"
              [queryParams]="{ tab: 'systems' }"
              [fragment]="'chat-' + done.systemId"
              >your chat links</a
            >.
          </p>
        </div>
      }
      @if (question(); as q) {
        @let asked = link.asked.value()!;
        <div question class="flex flex-col gap-4" data-testid="link-question">
          <div
            class="flex min-w-0 items-center gap-3"
            data-testid="link-who"
            [attr.data-checked]="!!asked.platformChecked"
          >
            @if (asked.avatar) {
              <img
                class="size-11 shrink-0 rounded-[10px]"
                width="44"
                height="44"
                alt=""
                data-testid="link-avatar"
                [src]="asked.avatar"
              />
            } @else {
              <app-tile icon="lucideMessagesSquare" class="size-11!" />
            }
            <div class="flex min-w-0 flex-col [overflow-wrap:anywhere]">
              <strong
                class="text-base leading-[1.375rem] font-semibold"
                data-testid="link-live-name"
                >{{ q.name }}</strong
              >
              <span class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]">{{
                q.who
              }}</span>
            </div>
          </div>
          <p class="text-sm leading-5 text-pretty" data-testid="link-as">{{ q.as }}</p>
          <app-notice tone="warn" data-testid="link-warning">
            <p class="font-semibold">Go on only if you wrote to the bot yourself a moment ago.</p>
            <p data-testid="link-when">{{ q.when }}</p>
            @for (doubt of q.doubts; track doubt) {
              <p>{{ doubt }}</p>
            }
          </app-notice>
          @if (q.waiting) {
            <p
              class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty"
              data-testid="link-waiting"
            >
              {{ q.waiting }}
            </p>
          }
          @if (asked.ownerNotice) {
            <p
              class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty"
              data-testid="link-owner-notice"
            >
              {{ asked.ownerNotice }}
            </p>
          }
        </div>
      }
    </app-link-page>
  `,
})
export class ChatLinkPage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);

  /** The route's `:companyId`. */
  readonly companyId = input.required<string>();

  protected readonly link = new LinkConfirmation(this.companyId, chatLink, {
    read: (call) => this.api.invoke(readChatLink, call),
    confirm: (call) => this.api.invoke(confirmChatLink, call),
  });

  protected readonly refusal = computed(() => {
    const error = this.link.refusal();
    return error ? linkRefusal(error) : null;
  });
  protected readonly platform = computed(() => {
    const link =
      this.link.linked() ?? (this.link.asked.hasValue() ? this.link.asked.value() : null);
    return link ? platformOf(link) : 'your chat';
  });
  protected readonly question = computed(() =>
    this.link.asked.hasValue()
      ? linkQuestion(this.link.asked.value(), this.session.user()?.email ?? 'yours')
      : null,
  );
}
