import { aCommunityLicence, aLicence, anInstanceEvent } from '../../testing/fixtures';
import { closePage, openPage, type OpenPage } from '../../testing/open-page';
import { Refuse } from '../../testing/serve';
import { words } from '../../testing/words';
import { InstanceAudit } from './instance-audit';

const VERIFY = 'GET /api/admin/audit-events/verification';

describe('InstanceAudit', () => {
  let page: OpenPage<InstanceAudit>;

  const open = async (licence = aLicence()) => {
    page = await openPage(
      InstanceAudit,
      { 'GET /api/admin/audit-events': { items: [anInstanceEvent()] } },
      { licence },
    );
  };

  afterEach(() => closePage(page));

  it('shows the events, and checks that none was altered', async () => {
    await open();
    expect(page.el.querySelectorAll('[data-testid=audit-event]')).toHaveLength(1);
    await page.click(page.find('verify-chain'), {
      [VERIFY]: { valid: true, checkedEvents: 12408 },
    });
    expect(words(page.find('verification'))).toContain('12,408');
  });

  it('says so when the check is refused', async () => {
    await open();
    await page.click(page.find('verify-chain'), { [VERIFY]: new Refuse(403, 'FORBIDDEN') });
    expect(page.el.textContent).toContain(
      'Only instance admins check the audit log of the instance.',
    );
  });

  it('says what the check needs without the licence for it', async () => {
    await open(aCommunityLicence());
    expect(page.find('verify-chain')).toBeNull();
    expect(words(page.find('audit-community'))).toContain('needs a Pro licence');
  });
});
