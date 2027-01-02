import type { GmailLink, OAuthGrant } from '../../api/generated/models';
import { aCurrentUser, aMembership } from '../../testing/fixtures';
import { closePage, openPage, type OpenPage } from '../../testing/open-page';
import { type Answer, Refuse } from '../../testing/serve';
import { words } from '../../testing/words';
import { AppsPage } from './apps-page';

const CLAUDE: OAuthGrant = {
  id: 'g1',
  client: {
    clientId: 'https://claude.ai/oauth/claude-code-client-metadata',
    name: 'Claude Code',
    domain: 'claude.ai',
  },
  companyId: 'c1',
  companyName: 'Acme',
  scopes: ['tinfirm:read', 'tinfirm:write'],
  grantedAt: '2026-10-07T08:00:00Z',
  lastUsedAt: '2026-10-07T09:00:00Z',
};
const INSPECTOR: OAuthGrant = {
  id: 'g2',
  client: { clientId: 'mcp-inspector', name: 'MCP Inspector' },
  companyId: 'c2',
  companyName: 'Globex',
  scopes: ['tinfirm:read'],
  grantedAt: '2026-10-06T08:00:00Z',
  lastUsedAt: null,
};

const LINK: GmailLink = {
  id: 'l1',
  companyId: 'c1',
  companyName: 'Acme',
  googleEmail: 'alice@gmail.test',
  linkedAt: '2026-10-19T08:00:00Z',
  lastUsedAt: '2026-10-20T09:00:00Z',
};

describe('Connected apps', () => {
  let page: OpenPage<AppsPage>;

  const open = async (grants: Answer, links: Answer = { items: [] }, companies = 2) => {
    const memberships = ['Acme', 'Globex']
      .slice(0, companies)
      .map((companyName, i) => aMembership('MEMBER', { companyId: `c${i + 1}`, companyName }));
    page = await openPage(
      AppsPage,
      {
        'GET /api/me/oauth/grants': grants,
        'GET /api/me/gmail/links': links,
        'GET /api/me/tokens': [],
      },
      { user: aCurrentUser({ memberships }) },
    );
  };

  afterEach(() => closePage(page));

  it('lists each app with what it may do, its company, last use and maker', async () => {
    await open([CLAUDE, INSPECTOR]);
    expect(words(page.find('grant-g1'))).toMatch(
      /^Claude Code Reads and writes in Acme · used .* · since .* · claude\.ai Disconnect$/,
    );
    expect(words(page.find('grant-g2'))).toContain('Reads in Globex · never used');
  });

  it('leaves the company out for a reader who is in one', async () => {
    await open([CLAUDE], { items: [] }, 1);
    expect(words(page.find('grant-g1'))).toContain('Reads and writes · used');
  });

  it('says how an app gets here while there is none', async () => {
    await open([]);
    expect(words(page.find('no-apps'))).toContain('None yet. An AI client');
    expect(page.find('gmail-links')).toBeNull();
  });

  it('disconnects an app after a question', async () => {
    await open([CLAUDE, INSPECTOR]);
    expect(await page.click(page.button('Disconnect Claude Code from Acme'))).toEqual([]);
    await page.click(page.find('confirm-disconnect-app'), {
      'DELETE /api/me/oauth/grants/g1': null,
    });
    expect(page.find('grant-g1')).toBeNull();
    expect(page.find('grant-g2')).not.toBeNull();
    expect(page.notify.success).toHaveBeenCalledWith(
      'Claude Code disconnected',
      'It no longer works in Acme.',
    );
  });

  it('shows a failed load with a retry', async () => {
    await open(new Refuse(500, 'INTERNAL'));
    expect(page.el.textContent).toContain('Couldn’t load your connected apps');
    await page.click(page.button('Try again'), { 'GET /api/me/oauth/grants': [CLAUDE] });
    expect(page.find('grant-g1')).not.toBeNull();
  });

  describe('the Google accounts linked for the Gmail add-on (ADR-0083)', () => {
    const DISCONNECT = 'DELETE /api/companies/c1/gmail/links/l1';

    it('stand among them, each with its company', async () => {
      await open([], { items: [LINK] });
      expect(words(page.find('gmail-link-l1'))).toMatch(
        /^alice@gmail\.test Gmail add-on in Acme · used .* · since/,
      );
    });

    it('are disconnected after a question, and stay when the server refuses', async () => {
      await open([], { items: [LINK] });
      await page.click(page.button('Disconnect alice@gmail.test from Acme'));
      await page.click(page.find('gmail-link-disconnect'), {
        [DISCONNECT]: new Refuse(500, 'INTERNAL'),
      });
      expect(page.find('gmail-link-l1')).not.toBeNull();
      expect(page.notify.success).not.toHaveBeenCalled();

      await page.click(page.find('gmail-link-disconnect'), { [DISCONNECT]: null });
      expect(page.find('gmail-link-l1')).toBeNull();
      expect(page.notify.success).toHaveBeenCalledWith(
        'alice@gmail.test disconnected',
        'Gmail no longer acts as you in Acme.',
      );
    });
  });
});
