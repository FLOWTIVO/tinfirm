import { IDS } from '../../../testing/fixtures';
import { closePage, type OpenPage } from '../../../testing/open-page';
import { Refuse } from '../../../testing/serve';
import { openSection } from '../../../testing/settings-section';
import { words } from '../../../testing/words';
import { AccessReviewSetting } from './access-review-setting';

const SETTINGS = '/api/companies/c1/access-review-settings';
const DUE = '/api/companies/c1/access-reviews';

describe('AccessReviewSetting (ADR-0128)', () => {
  let page: OpenPage<AccessReviewSetting>;

  const open = async (intervalDays: number, due: object = { items: [], total: 0 }) => {
    page = await openSection(AccessReviewSetting, 'access-reviews', {
      [`GET ${SETTINGS}`]: { intervalDays },
      [`GET ${DUE}`]: due,
    });
  };
  const choices = () => [...page.el.querySelectorAll<HTMLInputElement>('app-segmented input')];
  const label = (choice?: HTMLInputElement) => words(choice?.closest('label'));
  const picked = () => label(choices().find((choice) => choice.checked));

  afterEach(() => closePage(page));

  it('shows the interval, the company’s own value among the choices, and that nothing is overdue', async () => {
    await open(45);
    expect(choices().map(label)).toEqual(['30', '45', '60', '90', '180', '365 days']);
    expect(picked()).toBe('45');
    expect(words(page.find('no-overdue-reviews'))).toBe('No agent’s review is overdue.');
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
    const rows = [...page.find('access-reviews-due')!.querySelectorAll('a')];
    expect(rows.map((a) => a.getAttribute('href'))).toEqual([
      `/c/c1/agents/${IDS.agent}#access-review`,
      '/c/c1/agents/a-orphan#access-review',
    ]);
    expect(words(rows[0])).toMatch(/Business analyst.*Since.*Bob Svoboda · never reviewed/);
    expect(words(rows[1])).toMatch(/Tester.*no owner, the admins’ · last on/);
    expect(page.el.textContent).toContain('And 3 more.');
  });

  it('saves a new interval at once and reads the overdue reviews again', async () => {
    await open(90);
    const [put, due] = await page.click(choices()[3], {
      [`PUT ${SETTINGS}`]: { intervalDays: 180 },
      [`GET ${DUE}`]: { items: [], total: 0 },
    });
    expect(put.request.body).toEqual({ intervalDays: 180 });
    expect(due.request.url).toBe(DUE);
    expect(picked()).toBe('180');
    expect(page.notify.success).toHaveBeenCalledWith('Access reviews are due every 180 days');
  });

  it('shows the saved interval again when the change is refused', async () => {
    await open(90);
    await page.click(choices()[0], {
      [`PUT ${SETTINGS}`]: new Refuse(403, 'FORBIDDEN'),
      [`GET ${SETTINGS}`]: { intervalDays: 90 },
    });
    expect(picked()).toBe('90');
    expect(words(page.find('access-review-setting-error'))).toBe(
      'Only owners and admins change this setting.',
    );
  });
});
