import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { AuditEvent } from '../api/generated/models';
import { provideTestHttp, settle } from '../testing/test-helpers';
import { words } from '../testing/words';
import { AuditLog } from './audit-log';

const EVENTS = '/api/admin/audit-events';
const USER = '0192f0c4-7d1e-7c3a-9b4e-2f1a3c5d7e9f';

function anEvent(seq: number, overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: `e${seq}`,
    seq,
    occurredAt: '2026-10-12T08:00:00Z',
    actor: { type: 'USER', id: USER, display: 'Olga Owner' },
    action: 'user.created',
    targetType: 'user',
    targetId: USER,
    hash: 'a'.repeat(64),
    prevHash: 'b'.repeat(64),
    ...overrides,
  };
}

describe('AuditLog, the instance’s', () => {
  let fixture: ComponentFixture<AuditLog>;
  let http: HttpTestingController;
  let el: HTMLElement;

  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [AuditLog], providers: [...provideTestHttp()] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AuditLog);
    fixture.componentRef.setInput('scope', { kind: 'instance' });
    el = fixture.nativeElement;
    await settle();
  });
  afterEach(() => {
    http.verify();
    document.querySelector('.cdk-overlay-container')?.replaceChildren();
  });

  const rows = () =>
    Array.from(el.querySelectorAll('[data-testid=audit-event]')).map((r) =>
      words(r.querySelector('button')),
    );

  it('reads its events in pages, without filters to offer', async () => {
    http
      .expectOne((r) => r.url === EVENTS)
      .flush({
        items: [
          anEvent(2),
          anEvent(1, { actor: { type: 'SYSTEM', id: null, display: 'system' }, details: {} }),
        ],
        nextCursor: 'next',
      });
    await settle();
    expect(rows()[0]).toMatch(/^Olga Owner 2 \d\d:\d\d:\d\d Created the user$/);
    expect(rows()[1]).toMatch(/^Tinfirm 1 /);

    el.querySelector<HTMLButtonElement>('[data-testid=audit-event] button')!.click();
    await settle();
    await fixture.whenStable();
    expect(document.querySelector('[data-testid=quick-filter]')).toBeNull();
    expect(words(document.querySelector('[data-testid=audit-entry]'))).toContain(`On User ${USER}`);

    Array.from(el.querySelectorAll('button'))
      .find((b) => words(b) === 'Load more')!
      .click();
    await settle();
    const more = http.expectOne((r) => r.url === EVENTS);
    expect(more.request.params.get('cursor')).toBe('next');
    more.flush({ items: [anEvent(0, { prevHash: '0'.repeat(64) })], nextCursor: null });
    await settle();
    expect(rows()).toHaveLength(3);
    expect(words(el.querySelector('[data-testid=audit-end]'))).toBe(
      '3 entries. Nothing was recorded before.',
    );
  });

  it('names each user as the server named them, and one who is gone by their id alone', async () => {
    http
      .expectOne((r) => r.url === EVENTS)
      .flush({
        items: [
          anEvent(2, { targetName: 'Olga Owner' }),
          anEvent(1, {
            targetName: null,
            actor: { type: 'USER', id: USER, display: 'deleted user' },
          }),
        ],
        nextCursor: null,
      });
    await settle();
    expect(rows()[0]).toMatch(/^Olga Owner .+ Created Olga Owner$/);
    expect(rows()[1]).toMatch(/^Deleted user .+ Created the user$/);
  });

  it('says when the log holds nothing yet', async () => {
    http.expectOne((r) => r.url === EVENTS).flush({ items: [] });
    await settle();
    expect(words(el.querySelector('[data-testid=audit-empty]'))).toContain('No entries yet');
    expect(el.textContent).not.toContain('Clear the filters');
  });
});
