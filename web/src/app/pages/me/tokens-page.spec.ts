import type { PersonalAccessToken } from '../../api/generated/models';
import { aCurrentUser, aMembership } from '../../testing/fixtures';
import { closePage, openPage, type OpenPage, overlay } from '../../testing/open-page';
import { type Answer, Refuse } from '../../testing/serve';
import { submitForm, typeInto } from '../../testing/test-helpers';
import { words } from '../../testing/words';
import { ActsAsYou } from './acts-as-you';
import { TokensPage } from './tokens-page';

const TOKENS = '/api/me/tokens';
const LAPTOP: PersonalAccessToken = {
  id: 't1',
  name: 'Laptop',
  scope: 'DECIDE',
  createdAt: '2026-10-01T10:00:00Z',
  expiresAt: '2099-01-01T00:00:00Z',
  lastUsedAt: '2026-10-07T09:00:00Z',
};
const CI: PersonalAccessToken = {
  id: 't2',
  name: 'CI',
  scope: 'READ',
  createdAt: '2026-09-01T10:00:00Z',
  expiresAt: '2026-09-02T10:00:00Z',
  lastUsedAt: null,
};
const SCRIPT: PersonalAccessToken = {
  id: 't3',
  name: 'Script',
  scope: 'WRITE',
  createdAt: '2026-09-01T10:00:00Z',
  expiresAt: null,
};

const ACME = aMembership('MEMBER', { companyId: 'c1', companyName: 'Acme' });
const GLOBEX = aMembership('ADMIN', { companyId: 'c2', companyName: 'Globex' });

describe('Access tokens', () => {
  let page: OpenPage<TokensPage>;

  const open = async (tokens: Answer = [LAPTOP, CI, SCRIPT]) => {
    page = await openPage(
      TokensPage,
      {
        [`GET ${TOKENS}`]: tokens,
        'GET /api/me/oauth/grants': [],
        'GET /api/me/gmail/links': { items: [] },
      },
      { user: aCurrentUser({ memberships: [ACME, GLOBEX] }), providers: [ActsAsYou] },
    );
  };
  const row = (id: string) => words(page.find(`token-${id}`));
  const show = (id: string) => page.click(page.find(`token-${id}`));

  afterEach(() => closePage(page));

  it('lists them with their end, scope and last use, never a value', async () => {
    await open();
    expect(row('t1')).toMatch(/^Laptop Until .*2099 · decides · used /);
    expect(row('t2')).toBe('CI Expired · reads · never used');
    expect(row('t3')).toBe('Script Never ends · writes · never used');
    expect(page.el.textContent).not.toContain('tfp_');
  });

  it('opens one with what it may do and which companies it reaches (D9)', async () => {
    await open([{ ...LAPTOP, companyIds: ['c2'] }]);
    await show('t1');
    expect(words(page.find('token-panel'))).toContain('May Read, write and decide');
    expect(words(page.find('token-companies'))).toBe('Globex');
  });

  it('renews one for another 90 days', async () => {
    await open();
    await show('t1');
    const [renewed] = await page.click(page.find('renew-token'), {
      [`POST ${TOKENS}/t1/renew`]: { ...LAPTOP, expiresAt: '2099-04-01T00:00:00Z' },
    });
    expect(renewed.request.method).toBe('POST');
    expect(page.notify.success).toHaveBeenCalledWith(
      'Laptop renewed',
      'It works for another 90 days.',
    );
    expect(page.find('token-panel')).toBeNull();
    expect(row('t1')).toContain('Apr 1, 2099');
  });

  it('renews none that has expired, or that never ends', async () => {
    await open();
    await show('t2');
    expect(page.find('renew-token')).toBeNull();
    expect(words(page.find('token-note'))).toContain('create a new one');
    await page.click(page.button('Close'));
    await show('t3');
    expect(page.find('renew-token')).toBeNull();
    expect(words(page.find('token-note'))).toBe('');
  });

  it('says TOKEN_EXPIRED when one expired before its renewal', async () => {
    await open();
    await show('t1');
    await page.click(page.find('renew-token'), {
      [`POST ${TOKENS}/t1/renew`]: new Refuse(409, 'TOKEN_EXPIRED'),
    });
    expect(words(page.find('renew-error'))).toBe(
      'This token has expired, and an expired token is not renewed. Create a new one.',
    );
  });

  it('revokes one after a question, which shows a refusal', async () => {
    await open();
    await show('t1');
    expect(await page.click(page.find('revoke-token'))).toEqual([]);
    expect(overlay()!.textContent).toContain('Revoke Laptop?');
    await page.click(page.find('confirm-revoke-token'), {
      [`DELETE ${TOKENS}/t1`]: new Refuse(404, 'NOT_FOUND'),
    });
    expect(overlay()!.textContent).toContain('This token no longer exists.');
    expect(page.find('token-t1')).not.toBeNull();

    await page.click(page.find('confirm-revoke-token'), { [`DELETE ${TOKENS}/t1`]: null });
    expect(page.find('token-t1')).toBeNull();
    expect(page.find('token-t2')).not.toBeNull();
    expect(page.notify.success).toHaveBeenCalledWith('Laptop revoked', 'It no longer works.');
  });

  it('puts a new one on top of the list', async () => {
    await open([CI]);
    await page.click(page.find('new-token'));
    typeInto(overlay()!.querySelector('#token-name'), 'Laptop');
    typeInto(overlay()!.querySelector('#token-current-password'), 'correct horse battery staple');
    submitForm(overlay()!.querySelector('#create-token-form'));
    await page.answer({
      [`POST ${TOKENS}`]: {
        token: 'tfp_x',
        personalAccessToken: LAPTOP,
        ownerNotice: { companies: [] },
      },
    });
    const ids = [...page.el.querySelectorAll<HTMLElement>('[data-testid^=token-t]')].map(
      (row) => row.dataset['testid'],
    );
    expect(ids).toEqual(['token-t1', 'token-t2']);
  });

  it('says what a token is for while there is none', async () => {
    await open([]);
    expect(words(page.find('no-tokens'))).toContain('None yet.');
  });

  it('shows a failed load with a retry', async () => {
    await open(new Refuse(500, 'INTERNAL'));
    expect(page.el.textContent).toContain('Couldn’t load your tokens');
    await page.click(page.button('Try again'), { [`GET ${TOKENS}`]: [LAPTOP] });
    expect(page.find('token-t1')).not.toBeNull();
  });
});
