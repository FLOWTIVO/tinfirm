import type { Company } from '../../../api/generated/models';
import { aLicence, anEnterpriseLicence } from '../../../testing/fixtures';
import { closePage, openPage, type OpenPage } from '../../../testing/open-page';
import { type Answer, Refuse } from '../../../testing/serve';
import { words } from '../../../testing/words';
import { Companies } from './companies';

const ACME: Company = {
  id: 'c1',
  name: 'Acme',
  key: 'acme',
  myRole: 'OWNER',
  createdAt: '2026-02-03T10:00:00Z',
};
const BETA: Company = { id: 'c2', name: 'Beta Labs', key: null, createdAt: '2026-10-23T10:00:00Z' };

describe('Companies', () => {
  let page: OpenPage<Companies>;

  const open = async (answer: Answer, licence = anEnterpriseLicence({ companiesLicensed: 5 })) => {
    page = await openPage(Companies, { 'GET /api/companies': answer }, { licence });
  };

  afterEach(() => closePage(page));

  it('lists each with its key and the reader’s role, and opens it', async () => {
    await open({ items: [ACME, BETA] });
    const rows = [...page.el.querySelectorAll('[data-testid=company]')];
    expect(words(rows[0])).toMatch(/^Acme acme · You are its Owner · /);
    expect(words(rows[1])).toMatch(/^Beta Labs No key · You are not in it · /);
    expect(rows.map((row) => row.querySelector('a')!.getAttribute('href'))).toEqual([
      '/c/c1/inbox',
      '/c/c2/inbox',
    ]);
    expect(page.el.textContent).toContain('2 of up to 5 companies');
    expect(page.find('companies-edition')).toBeNull();
    expect(words(page.find('companies-declared'))).toContain('TINFIRM_COMPANIES_<KEY>_NAME');
  });

  it('says what several companies need without the licence for them', async () => {
    await open({ items: [ACME] }, aLicence());
    expect(words(page.find('companies-edition'))).toContain('need an Enterprise licence');
    expect(page.el.textContent).toContain('1 company');
  });

  it('says how the first company comes while there is none', async () => {
    await open({ items: [] });
    expect(words(page.find('no-companies'))).toContain('The server creates it at its next start.');
  });

  it('shows a failed load with a retry', async () => {
    await open(new Refuse(500, 'INTERNAL'));
    expect(page.el.textContent).toContain('Couldn’t load the companies');
    await page.click(page.button('Try again'), { 'GET /api/companies': { items: [ACME] } });
    expect(page.find('company')).not.toBeNull();
  });
});
