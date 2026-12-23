import { inject } from '@angular/core';
import { type CanActivateFn, RedirectCommand, Router } from '@angular/router';
import { Session } from '../../core/session';

/** A token as the server hands it out: 32 random bytes, base64url; anything else is no token. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,200}$/;

function storage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * The token of a sign-in link, `{path}/{companyId}#{token}`. It travels in the fragment, which no
 * request carries, and in request bodies only. The guard keeps it in this tab's session storage
 * across the sign-in and takes it out of the address, so that it reaches no history, no `returnUrl`
 * and no log; the page sends it and forgets it once the link is settled.
 */
export class LinkToken {
  /** `key`: the prefix in the session storage. `path`: the page's, without the company. */
  constructor(
    private readonly key: string,
    private readonly path: string,
  ) {}

  stash(companyId: string, token: string): void {
    storage()?.setItem(this.key + companyId, token);
  }

  read(companyId: string): string | null {
    return storage()?.getItem(this.key + companyId) ?? null;
  }

  forget(companyId: string): void {
    storage()?.removeItem(this.key + companyId);
  }

  /**
   * Keeps the fragment's token, or forgets the one it has when the fragment is none. Then sends
   * whoever is not signed in to the login with a `returnUrl` without it, and drops it from the
   * address of whoever is.
   */
  readonly guard: CanActivateFn = async (route) => {
    const session = inject(Session);
    const router = inject(Router);
    const companyId = route.paramMap.get('companyId') ?? '';
    const fragment = route.fragment;
    if (fragment) {
      // A damaged link is no reason to ask about an earlier one, whose token may still be here.
      if (TOKEN_PATTERN.test(fragment)) this.stash(companyId, fragment);
      else this.forget(companyId);
    }
    const user = await session.ensureLoaded();
    if (!user) {
      return router.createUrlTree(['/login'], {
        queryParams: { returnUrl: `${this.path}/${encodeURIComponent(companyId)}` },
      });
    }
    if (fragment) {
      return new RedirectCommand(router.createUrlTree([this.path, companyId]), {
        replaceUrl: true,
      });
    }
    return true;
  };
}

/** A chat sign-in link's (package 5, §5.4), which the bot sends in a direct message. */
export const chatLinkToken = new LinkToken('tinfirm.chat-link.', '/link');

/** A Gmail sign-in link's (ADR-0083), which the Gmail add-on opens in a window. */
export const gmailLinkToken = new LinkToken('tinfirm.gmail-link.', '/gmail/link');
