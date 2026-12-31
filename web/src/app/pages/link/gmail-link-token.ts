import { LinkToken } from './link-token';

/** A Gmail sign-in link's token (ADR-0083), which the Gmail add-on opens in a window. */
export const gmailLink = new LinkToken('tinfirm.gmail-link.', '/gmail/link');

export const gmailLinkGuard = gmailLink.guard;

export function gmailLinkToken(companyId: string): string | null {
  return gmailLink.read(companyId);
}

export function stashGmailLinkToken(companyId: string, token: string): void {
  gmailLink.stash(companyId, token);
}
