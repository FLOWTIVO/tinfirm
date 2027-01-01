import type { Role } from '../../../api/generated/models';
import { closePage, type OpenPage, overlay } from '../../../testing/open-page';
import { Refuse } from '../../../testing/serve';
import { openSection } from '../../../testing/settings-section';
import { words } from '../../../testing/words';
import { MemberUseSettings } from './member-use-settings';

const SYSTEMS = '/api/companies/c1/system-settings';
const COMPANY = '/api/companies/c1/settings';
const LIMITS = { default: 30, max: 300 };
const company = (triggerSubscriptions: boolean, version = 1, limits = LIMITS) => ({
  triggerFiringsPerHour: limits,
  triggerSubscriptions,
  version,
});

describe('MemberUseSettings', () => {
  let page: OpenPage<MemberUseSettings>;

  const open = async (personalMcpServers: boolean, plans: boolean, role: Role = 'ADMIN') => {
    page = await openSection(
      MemberUseSettings,
      'members',
      { [`GET ${SYSTEMS}`]: { personalMcpServers }, [`GET ${COMPANY}`]: company(plans) },
      { role },
    );
  };
  const servers = () => page.el.querySelector<HTMLButtonElement>('#personal-mcp-servers')!;
  const plans = () => page.el.querySelector<HTMLButtonElement>('#trigger-subscriptions-switch')!;

  afterEach(() => closePage(page));

  it('reads both switches, each with a name of its own', async () => {
    await open(true, false);
    expect(servers().ariaChecked).toBe('true');
    expect(servers().ariaLabel).toBe('Members’ own MCP servers');
    expect(plans().ariaChecked).toBe('false');
    expect(plans().ariaLabel).toBe('Triggers paid with their author’s subscription');
  });

  it('is read-only for a member', async () => {
    await open(true, false, 'MEMBER');
    expect(servers().disabled).toBe(true);
    expect(plans().disabled).toBe(true);
  });

  describe('members’ own MCP servers', () => {
    it('turns them on at once', async () => {
      await open(false, false);
      const [put] = await page.click(servers(), {
        [`PUT ${SYSTEMS}`]: { personalMcpServers: true },
      });
      expect(put.request.body).toEqual({ personalMcpServers: true });
      expect(servers().ariaChecked).toBe('true');
      expect(page.notify.success).toHaveBeenCalledWith('Members’ own MCP servers are on');
    });

    it('asks before it turns them off, and says what then happens', async () => {
      await open(true, false);
      expect(await page.click(servers())).toEqual([]);
      expect(overlay()?.textContent).toContain('no conversation uses them');

      const [put] = await page.click(page.find('confirm-servers-off'), {
        [`PUT ${SYSTEMS}`]: { personalMcpServers: false },
      });
      expect(put.request.body).toEqual({ personalMcpServers: false });
      expect(servers().ariaChecked).toBe('false');
    });

    it('leaves them on when the question is cancelled', async () => {
      await open(true, false);
      await page.click(servers());
      expect(await page.click(page.button('Cancel'))).toEqual([]);
      expect(servers().ariaChecked).toBe('true');
    });

    it('puts the switch back and says why when the server refuses', async () => {
      await open(false, false);
      await page.click(servers(), { [`PUT ${SYSTEMS}`]: new Refuse(403, 'FORBIDDEN') });
      expect(servers().ariaChecked).toBe('false');
      expect(words(page.find('personal-mcp-error'))).toBe(
        'Only owners and admins change this setting.',
      );
    });
  });

  describe('triggers on a subscription (ADR-0085)', () => {
    it('asks before it turns it on, and sends the limits as they are at that moment', async () => {
      await open(false, false);
      expect(await page.click(plans())).toEqual([]);
      expect(words(page.find('trigger-subscriptions-panel'))).toContain(
        'is your company’s call, not Tinfirm’s',
      );

      // Another admin lowered the limits meanwhile: the save sends those and their version.
      const latest = { default: 10, max: 50 };
      const [, put] = await page.click(page.find('confirm-plans-on'), {
        [`GET ${COMPANY}`]: company(false, 2, latest),
        [`PUT ${COMPANY}`]: company(true, 3, latest),
      });
      expect(put.request.body).toEqual({
        triggerFiringsPerHour: latest,
        triggerSubscriptions: true,
        version: 2,
      });
      expect(plans().ariaChecked).toBe('true');
      expect(page.notify.success).toHaveBeenCalledWith(
        'Triggers may pay with their author’s subscription',
      );
    });

    it('leaves it off when the question is cancelled', async () => {
      await open(false, false);
      await page.click(plans());
      expect(await page.click(page.button('Cancel'))).toEqual([]);
      expect(plans().ariaChecked).toBe('false');
      expect(page.find('trigger-subscriptions-panel')).toBeNull();
    });

    it('turns it off at once', async () => {
      await open(false, true);
      const [, put] = await page.click(plans(), {
        [`GET ${COMPANY}`]: company(true),
        [`PUT ${COMPANY}`]: company(false, 2),
      });
      expect(put.request.body).toEqual({
        triggerFiringsPerHour: LIMITS,
        triggerSubscriptions: false,
        version: 1,
      });
      expect(page.notify.success).toHaveBeenCalledWith('Triggers pay with a budget');
    });

    it('reads the setting again when someone else saved first, and says so', async () => {
      await open(false, true);
      let reads = 0;
      await page.click(plans(), {
        [`GET ${COMPANY}`]: () => (reads++ === 0 ? company(true) : company(false, 2)),
        [`PUT ${COMPANY}`]: new Refuse(409, 'SETTINGS_CHANGED'),
      });
      expect(plans().ariaChecked).toBe('false');
      expect(words(page.find('trigger-subscriptions-error'))).toContain(
        'Someone changed these settings meanwhile.',
      );
      expect(page.notify.success).not.toHaveBeenCalled();
    });
  });
});
