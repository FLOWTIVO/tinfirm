import type { Licence } from '../../../api/generated/models';
import { Session } from '../../../core/session';
import { aCommunityLicence, aLicence } from '../../../testing/fixtures';
import { closePage, type OpenPage } from '../../../testing/open-page';
import { openSection } from '../../../testing/settings-section';
import { words } from '../../../testing/words';
import { LicenceSettings } from './licence-settings';

describe('LicenceSettings', () => {
  let page: OpenPage<LicenceSettings>;

  const open = async (licence: Licence, instanceAdmin = false) => {
    page = await openSection(
      LicenceSettings,
      'licence',
      {},
      {
        licence,
        providers: [{ provide: Session, useValue: { isInstanceAdmin: () => instanceAdmin } }],
      },
    );
  };
  const text = (id: string) => words(page.find(id));

  afterEach(() => closePage(page));

  it('shows an Owner or Admin the edition, the seats and the end, read-only', async () => {
    await open(aLicence());
    expect(text('licence-edition')).toBe('Pro');
    expect(text('licence-state')).toBe('Active');
    expect(text('licence-seats')).toContain('12 of 20 seats used');
    expect(text('licence-ends')).toContain('31 March 2027');
    expect(page.el.querySelector('input, textarea')).toBeNull();
    expect(page.find('instance-licence')?.hasAttribute('href')).toBe(false);
    expect(page.el.textContent).toContain('instance admin');
  });

  it('leads an instance admin to the instance’s licence', async () => {
    await open(aLicence(), true);
    expect(page.find('instance-licence')?.getAttribute('href')).toBe('/admin/licence');
  });

  it('says Community without an end', async () => {
    await open(aCommunityLicence());
    expect(text('licence-edition')).toBe('Community');
    expect(text('licence-seats')).toContain('12 seats used');
    expect(page.find('licence-ends')).toBeNull();
  });
});
