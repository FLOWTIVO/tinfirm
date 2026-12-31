import { HttpTestingController } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { aFullInbox, INBOX_ITEMS } from '../testing/fixtures';
import { provideTestHttp, settle } from '../testing/test-helpers';
import { CurrentCompany } from './current-company';
import { InboxCounts } from './inbox-counts';

describe('InboxCounts', () => {
  it('counts each source of drafts and the serious findings once, beside the decisions and the cards', async () => {
    TestBed.configureTestingModule({
      providers: [
        ...provideTestHttp(),
        { provide: CurrentCompany, useValue: { navTargetId: signal('c1') } },
      ],
    });
    const badge = TestBed.inject(InboxCounts);
    expect(badge.needsYou()).toBe(0);
    TestBed.tick();
    TestBed.inject(HttpTestingController)
      .expectOne((r) => r.url === '/api/companies/c1/inbox')
      .flush(aFullInbox());
    await settle();
    // One decision, one card, one credential, Claude Code's four drafts, which are one row, and the findings' row.
    expect(badge.needsYou()).toBe(5);
    expect(aFullInbox().items.filter((i) => i.kind === INBOX_ITEMS.DRAFTS().kind)).toHaveLength(1);
  });
});
