import { LinkToken } from './link-token';

/** A chat sign-in link's token (package 5, §5.4), which the bot sends in a direct message. */
export const chatLink = new LinkToken('tinfirm.chat-link.', '/link');

export const chatLinkGuard = chatLink.guard;

export function chatLinkToken(companyId: string): string | null {
  return chatLink.read(companyId);
}

export function stashChatLinkToken(companyId: string, token: string): void {
  chatLink.stash(companyId, token);
}
