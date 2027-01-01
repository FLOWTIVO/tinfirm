import type { MyAccount } from '../../../api/generated/models';
import type { Tone } from '../../../shared/place/state-text';

/** How one of the company's chats reads under You, Accounts: linked to whom, or how to link. */
export interface ChatLinkView {
  readonly linked: boolean;
  readonly tone: Tone;
  /** "Linked", "Not linked". */
  readonly word: string;
  /** What its panel says: how to link, or what the reader must do; empty while all is well. */
  readonly says: string;
  /** A sign-in to Slack it offers: to link, to let agents `read` channels too, or `again`. */
  readonly signIn: 'link' | 'read' | 'again' | null;
}

/** "Slack" or "Teams": the chat program, whatever the company calls its system. */
export function chatPlatform(item: MyAccount): string {
  return item.system.kind === 'TEAMS' ? 'Teams' : 'Slack';
}

/**
 * A link is made from the chat (package 5, §5.4), or, on Slack with its app, by signing in to Slack:
 * that account is the link too, and lets agents read channels as the member (`history`, open
 * point 13).
 */
export function chatLinkView(item: MyAccount): ChatLinkView {
  const platform = chatPlatform(item);
  const account = item.account;
  const slackApp = item.system.kind === 'SLACK' && item.oauthAvailable;
  const message = `the Tinfirm bot a direct message in ${platform}: it answers with a link that you confirm here, once.`;
  if (!account) {
    return {
      linked: false,
      tone: 'muted',
      word: 'Not linked',
      says: slackApp ? `Sign in to Slack, or send ${message}` : `Send ${message}`,
      signIn: slackApp ? 'link' : null,
    };
  }
  const working = account.status === 'OK';
  if (account.kind === 'OAUTH') {
    return {
      linked: true,
      tone: working ? 'good' : 'human',
      word: working ? 'Signed in' : 'Sign in again',
      says: working ? '' : 'Slack refused your sign-in, so agents no longer read channels as you.',
      signIn: working || !item.oauthAvailable ? null : 'again',
    };
  }
  return {
    linked: true,
    tone: working ? 'good' : 'warn',
    word: working ? 'Linked' : 'Linked, not working',
    says: slackApp ? 'Sign in to Slack too, and agents can read its channels as you.' : '',
    signIn: slackApp ? 'read' : null,
  };
}
