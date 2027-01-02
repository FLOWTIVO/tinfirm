import { computed, inject, Injectable, resource } from '@angular/core';
import { Api } from '../api/generated/api';
import { getInbox } from '../api/generated/functions';
import type { InboxCounts as Counts, InboxItem } from '../api/generated/models';
import { CurrentCompany } from './current-company';

/**
 * What waits on the caller, from `getInbox`'s `counts`, for the sidebar's badge (plan §3). The
 * badge counts what a person must act on: open decisions and cards (a Connect card or a choice of
 * grant, and for admins a system's credential to sign in again), each AI client or conversation
 * whose drafts wait for them, once however many it proposed, and once the serious security
 * findings (ADR-0125), which are one row too. Failed and waiting turns stay out of it: they are neutral (DESIGN.md, the scarce orange rule). The shell polls
 * {@link refresh}; the inbox page calls it after it acted.
 */
@Injectable({ providedIn: 'root' })
export class InboxCounts {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);

  private readonly inbox = resource({
    params: () => this.current.navTargetId(),
    loader: ({ params: companyId }) => this.api.invoke(getInbox, { companyId }),
  });

  /** The counts of the sidebar's company, while known. */
  readonly counts = computed<Counts | undefined>(() =>
    this.inbox.hasValue() ? this.inbox.value()?.counts : undefined,
  );

  /** What is in the caller's inbox, for a list that marks what asks for them; empty while unknown. */
  readonly items = computed<readonly InboxItem[]>(() =>
    this.inbox.hasValue() ? (this.inbox.value()?.items ?? []) : [],
  );

  /** Open decisions, cards, rows of drafts and of findings: what the badge shows; 0 while unknown. */
  readonly needsYou = computed(() => {
    const counts = this.counts();
    if (!counts) return 0;
    const rows = this.items().filter(
      (item) => item.kind === 'DRAFTS' || item.kind === 'SECURITY_FINDINGS',
    ).length;
    return counts.decisions + counts.bindings + counts.accounts + rows;
  });

  refresh(): void {
    if (this.inbox.isLoading()) return;
    this.inbox.reload();
  }
}
