import { Session } from '../../../core/session';
import type { Role } from '../../../api/generated/models';
import { closePage, type OpenPage } from '../../../testing/open-page';
import { openSection } from '../../../testing/settings-section';
import { typeInto } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { GeneralSettings } from './general-settings';

const COMPANY = { id: 'c1', name: 'Acme', createdAt: '2026-09-14T10:42:00Z' };

describe('GeneralSettings', () => {
  let page: OpenPage<GeneralSettings>;
  const refresh = vi.fn(() => Promise.resolve(null));

  const open = async (role: Role = 'ADMIN') => {
    page = await openSection(
      GeneralSettings,
      'general',
      {},
      { role, company: COMPANY, providers: [{ provide: Session, useValue: { refresh } }] },
    );
  };
  const name = () => page.el.querySelector<HTMLInputElement>('#company-name')!;

  afterEach(() => closePage(page));

  it('shows the name, the ID and when the company was made, and nothing to save', async () => {
    await open();
    expect(name().value).toBe('Acme');
    expect(words(page.find('company-id'))).toBe('c1');
    expect(page.el.textContent).toContain('2026');
    expect(page.find('unsaved-changes')).toBeNull();
    expect(page.asked).toEqual([]);
  });

  it('renames the company from its foot', async () => {
    await open();
    typeInto(name(), 'Acme Labs');
    await page.answer();
    expect(words(page.find('unsaved-changes'))).toBe('Not saved yet: the name');

    const [req] = await page.click(page.find('save-changes'), {
      'PATCH /api/companies/c1': { ...COMPANY, name: 'Acme Labs' },
    });
    expect(req.request.body).toEqual({ name: 'Acme Labs' });
    expect(page.current.company.set).toHaveBeenCalledWith({ ...COMPANY, name: 'Acme Labs' });
    expect(page.notify.success).toHaveBeenCalledWith(
      'Company renamed',
      "It's now called Acme Labs.",
    );
    expect(refresh).toHaveBeenCalled();
  });

  it('puts the name back on Discard', async () => {
    await open();
    typeInto(name(), 'Acme Labs');
    await page.answer();
    await page.click(page.find('discard-changes'));
    expect(name().value).toBe('Acme');
    expect(page.find('unsaved-changes')).toBeNull();
  });

  it('refuses an empty name before it asks the server', async () => {
    await open();
    typeInto(name(), '');
    await page.answer();
    expect(await page.click(page.find('save-changes'))).toEqual([]);
    expect(page.el.textContent).toContain('Enter a name.');
  });

  it('shows a member the name, read-only, and who changes it', async () => {
    await open('MEMBER');
    expect(name().disabled).toBe(true);
    expect(page.el.textContent).toContain('Only owners and admins can rename the company.');
  });
});
