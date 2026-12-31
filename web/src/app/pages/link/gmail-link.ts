import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideEye, lucideShieldAlert } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { Api } from '../../api/generated/api';
import { confirmGmailLink, readGmailLink } from '../../api/generated/functions';
import type { GmailLinkRequest } from '../../api/generated/models';
import { problemMessage, toProblem } from '../../api/problem';
import { Session } from '../../core/session';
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

/** What the page asks: which Google account, to which Tinfirm account, asked for when. */
export function gmailLinkQuestion(
  link: GmailLinkRequest,
  email: string,
  now: Date = new Date(),
): { who: string; when: string } {
  const account = link.googleEmail
    ? `The Google account ${link.googleEmail}`
    : 'This Google account';
  const asked = new Date(link.requestedAt);
  return {
    who: `${account}, in Gmail, to your Tinfirm account ${email}.`,
    when: `Asked for this link at ${formatClock(asked, now)}, ${formatRelative(asked, now)}.`,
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
  imports: [NgIcon, HlmAlertImports, LinkPage],
  providers: [provideIcons({ lucideEye, lucideShieldAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-link-page
      [companyId]="companyId()"
      [link]="link"
      [heading]="title()"
      label="Link your Google account"
      [refusal]="refusal()"
      incomplete="Choose Sign in to Tinfirm in Gmail again, and sign in in the window it opens."
      (confirm)="confirm()"
    >
      @if (link.linked(); as done) {
        <div linked class="flex min-w-0 flex-col gap-2">
          <p class="text-pretty">
            {{ done.googleEmail ?? 'The Google account' }} is linked to your account. What you ask
            agents in Gmail are your own conversations, with your own accounts and budget.
          </p>
          <p class="text-muted-foreground text-pretty">
            Close this window to go back to Gmail. You can disconnect the account on your profile in
            Tinfirm at any time.
          </p>
        </div>
      }
      @if (question(); as q) {
        <div question class="flex flex-col gap-5">
          <div class="flex flex-col gap-2 text-sm" data-testid="link-question">
            <p class="text-pretty" data-testid="link-who">{{ q.who }}</p>
            <p class="text-muted-foreground text-pretty" data-testid="link-when">{{ q.when }}</p>
          </div>
          <div hlmAlert class="border-human" data-testid="link-warning">
            <ng-icon name="lucideShieldAlert" class="text-human" aria-hidden="true" />
            <h2 hlmAlertTitle>Confirm only if you just chose Sign in to Tinfirm in Gmail</h2>
            <p hlmAlertDescription>
              Once linked, what this Google account asks in Gmail acts as you, with your accounts
              and budget.
            </p>
          </div>
          <div hlmAlert data-testid="link-owner-notice">
            <ng-icon name="lucideEye" aria-hidden="true" />
            <h2 hlmAlertTitle>These conversations are personal</h2>
            <p hlmAlertDescription>{{ link.asked.value()!.ownerNotice }}</p>
          </div>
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
  protected readonly title = computed(() => {
    if (this.link.linked()) return 'Your Google account is linked';
    if (this.link.declined()) return 'Not linked';
    if (this.refusal()) return 'Link your Google account';
    return 'Link your Google account to Tinfirm?';
  });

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
