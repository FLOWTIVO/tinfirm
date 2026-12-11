import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { IDS } from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeNotify,
  provideTestHttp,
  settle,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { AccessReviewSetting } from './access-review-setting';

const SETTINGS = '/api/companies/c1/access-review-settings';
const DUE = '/api/companies/c1/access-reviews';

describe('AccessReviewSetting (ADR-0122)', () => {
  let fixture: ComponentFixture<AccessReviewSetting>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  async function open(intervalDays: number, due: object) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      imports: [AccessReviewSetting],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        notifier.provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AccessReviewSetting);
    el = fixture.nativeElement;
    await settle();
    http.expectOne({ method: 'GET', url: SETTINGS }).flush({ intervalDays });
    http.expectOne({ method: 'GET', url: DUE }).flush(due);
    await stable();
  }

  async function stable() {
    await settle();
    await fixture.whenStable();
  }

  const select = () => el.querySelector<HTMLSelectElement>('#access-review-interval')!;
  const due = () => words(el.querySelector('[data-testid=access-reviews-due]'));

  afterEach(() => http.verify());

  it('shows the interval, the company’s own value among the choices, and that nothing is overdue', async () => {
    await open(45, { items: [], total: 0 });
    expect(Array.from(select().options).map((o) => o.value)).toEqual([
      '30',
      '45',
      '60',
      '90',
      '180',
      '365',
    ]);
    expect(select().value).toBe('45');
    expect(due()).toContain('No agent’s review is overdue.');
  });

  it('lists the overdue reviews with their owner, and links each to its review', async () => {
    await open(90, {
      items: [
        {
          agentId: IDS.agent,
          agentName: 'Business analyst',
          ownerPrincipalId: IDS.bob,
          ownerName: 'Bob Svoboda',
          dueAt: '2026-10-01T08:00:00Z',
          lastReviewedAt: null,
        },
        {
          agentId: 'a-orphan',
          agentName: 'Tester',
          ownerPrincipalId: null,
          ownerName: null,
          dueAt: '2026-11-01T08:00:00Z',
          lastReviewedAt: '2026-08-03T08:00:00Z',
        },
      ],
      total: 5,
    });
    const links = Array.from(
      el.querySelectorAll<HTMLAnchorElement>('[data-testid=access-reviews-due] a'),
    );
    expect(links.map((a) => a.textContent?.trim())).toEqual(['Business analyst', 'Tester']);
    expect(links[0].getAttribute('href')).toBe(`/c/c1/agents/${IDS.agent}#access-review`);
    expect(due()).toContain('Bob Svoboda · due since');
    expect(due()).toContain('never reviewed');
    expect(due()).toContain('No owner: the admins’');
    expect(due()).toContain('And 3 more.');
  });

  it('saves a new interval at once and reads the overdue reviews again', async () => {
    await open(90, { items: [], total: 0 });
    select().value = '180';
    select().dispatchEvent(new Event('change'));
    await settle();
    const req = http.expectOne({ method: 'PUT', url: SETTINGS });
    expect(req.request.body).toEqual({ intervalDays: 180 });
    req.flush({ intervalDays: 180 });
    await settle();
    http.expectOne({ method: 'GET', url: DUE }).flush({ items: [], total: 0 });
    await stable();
    expect(select().value).toBe('180');
    expect(notify.success).toHaveBeenCalledWith('Access reviews are due every 180 days');
  });
});
