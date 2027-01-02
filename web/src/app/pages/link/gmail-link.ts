import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucideMail } from '@ng-icons/lucide';
import { Api } from '../../api/generated/api';
import { confirmGmailLink, readGmailLink } from '../../api/generated/functions';
import type { GmailLinkRequest } from '../../api/generated/models';
import { problemMessage, toProblem } from '../../api/problem';
import { Session } from '../../core/session';
import { Notice } from '../../shared/place/notice';
import { Tile } from '../../shared/place/tile';
import { formatClock, formatRelative } from '../../shared/time';
import { LinkConfirmation } from './link-confirmation';
import { LinkPage } from './link-page';
import { gmailLink } from './gmail-link-token';

/** Why a link cannot be confirmed, in the words of this page: a heading and what to do. */
export function gmailLinkRefusal(error: unknown): { heading: string; text: string } {
  const problem = toProblem(error);
  switch (problem.code) {
    case 'GMAIL_LINK_EXPIRED':
      return {
        heading: 'This link has expired',
        text: 'A link works for 10 minutes. Choose Sign in to Tinfirm in Gmail again for a new one.',
      };
    case 'GMAIL_LINK_USED':
      return {
        heading: 'This link was already used',
        text: 'A link works once. If Gmail still asks you to sign in, choose Sign in to Tinfirm there again.',
      };
    case 'IDENTITY_IN_USE':
      return {
        heading: 'This Google account is someone else’s',
        text: 'Another member of this company linked this Google account. Nothing was linked; the link is used up.',
      };
    default:
      if (problem.status === 404) {
        return {
          heading: 'This link is not for this account',
          text: 'It is unknown, replaced by a newer one, for another company, or you are not a member of the company it links to. Check that you are signed in as yourself.',
        };
      }
      return { heading: 'Couldn’t check this link', text: problemMessage(error) };
  }
}

/** What the page asks: which Google account, to act as whom, asked for when. */
export function gmailLinkQuestion(
  link: GmailLinkRequest,
  email: string,
  now: Date = new Date(),
): { who: string; as: string; when: string } {
  const asked = new Date(link.requestedAt);
  return {
    who: link.googleEmail ?? 'This Google account',
    as: `Agents then answer you in Gmail as they do here, with the accounts and the budget of ${email}.`,
    when: `The link was asked for at ${formatClock(asked, now)}, ${formatRelative(asked, now)}.`,
  };
}

/**
 * The Gmail add-on's sign-in link (ADR-0083, decision 3): `/gmail/link/{companyId}#{token}`,
 * which the add-on opens in a window for a Google account that is not linked. After the Tinfirm
 * sign-in, it names the Google account (its email, as Google asserted it) and when the link was
 * asked for, warns to confirm only a link the person just asked for, says who reads such
 * conversations, and links on the person's confirmation only. Once linked, it tries to close its
 * window, which reloads the add-on in Gmail.
 */
@Component({
  selector: 'app-gmail-link',
  imports: [LinkPage, Notice, Tile],
  providers: [provideIcons({ lucideMail })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-link-page
      [companyId]="companyId()"
      [link]="link"
      app="Gmail"
      label="Link your Google account"
      [refusal]="refusal()"
      incomplete="Choose Sign in to Tinfirm in Gmail again, and sign in in the window it opens."
      (confirm)="confirm()"
    >
      @if (link.linked(); as done) {
        <div linked class="flex flex-col gap-2.5">
          <p class="text-[0.9375rem] leading-[1.375rem] text-pretty">
            Close this window to go back to Gmail. What {{ done.googleEmail ?? 'this account' }}
            asks there are your own conversations.
          </p>
          <p class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty">
            You can disconnect it under You, Profile at any time.
          </p>
        </div>
      }
      @if (question(); as q) {
        <div question class="flex flex-col gap-4" data-testid="link-question">
          <div class="flex min-w-0 items-center gap-3" data-testid="link-who">
            <app-tile icon="lucideMail" class="size-11!" />
            <div class="flex min-w-0 flex-col [overflow-wrap:anywhere]">
              <strong class="text-base leading-[1.375rem] font-semibold">{{ q.who }}</strong>
              <span class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]"
                >Google account, in the Tinfirm add-on in Gmail</span
              >
            </div>
          </div>
          <p class="text-sm leading-5 text-pretty" data-testid="link-as">{{ q.as }}</p>
          <app-notice tone="warn" data-testid="link-warning">
            <p class="font-semibold">
              Go on only if you chose Sign in to Tinfirm in Gmail yourself a moment ago.
            </p>
            <p data-testid="link-when">{{ q.when }}</p>
          </app-notice>
          <p
            class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty"
            data-testid="link-owner-notice"
          >
            {{ link.asked.value()!.ownerNotice }}
          </p>
        </div>
      }
    </app-link-page>
  `,
})
export class GmailLinkPage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);

  /** The route's `:companyId`. */
  readonly companyId = input.required<string>();

  protected readonly link = new LinkConfirmation(this.companyId, gmailLink, {
    read: (call) => this.api.invoke(readGmailLink, call),
    confirm: (call) => this.api.invoke(confirmGmailLink, call),
  });

  protected readonly refusal = computed(() => {
    const error = this.link.refusal();
    return error ? gmailLinkRefusal(error) : null;
  });
  protected readonly question = computed(() =>
    this.link.asked.hasValue()
      ? gmailLinkQuestion(this.link.asked.value(), this.session.user()?.email ?? 'yours')
      : null,
  );
  protected async confirm(): Promise<void> {
    if (!(await this.link.confirm())) return;
    // Gmail opened this window: closing it reloads the add-on. A browser may refuse, and the page
    // says to close it.
    try {
      globalThis.close();
    } catch {
      // The page stays, and asks to be closed.
    }
  }
}
