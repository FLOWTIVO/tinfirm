import type { Role, ScimStatus, ScimToken } from '../../../api/generated/models';
import { closePage, type OpenPage, overlay } from '../../../testing/open-page';
import { Refuse } from '../../../testing/serve';
import { openSection } from '../../../testing/settings-section';
import { submitForm, typeInto } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { ScimSettings } from './scim-settings';

const BASE = '/api/companies/c1/scim';
const TOKENS = `${BASE}/tokens`;

const ENABLED: ScimStatus = {
  enabled: true,
  licensed: true,
  baseUrl: 'https://tinfirm.example.com/scim/v2',
  defaultRole: 'MEMBER',
  roleSource: 'IDP',
};
const ENTRA: ScimToken = {
  id: 'k1',
  name: 'Entra ID',
  createdAt: '2026-10-01T10:00:00Z',
  createdByName: 'Olga Owner',
  lastUsedAt: '2026-10-22T09:00:00Z',
};
const OLD: ScimToken = {
  id: 'k0',
  name: 'Old Entra ID',
  createdAt: '2026-01-01T10:00:00Z',
  revokedAt: '2026-10-01T11:00:00Z',
};

describe('ScimSettings', () => {
  let page: OpenPage<ScimSettings>;

  const open = async (role: Role, status = ENABLED, tokens = [ENTRA, OLD]) => {
    page = await openSection(
      ScimSettings,
      'sign-in/scim',
      {
        [`GET ${BASE}`]: status,
        [`GET ${TOKENS}`]: { items: tokens },
        'GET /api/companies/c1/sign-in': { providers: [], samlServed: false },
      },
      { role },
    );
  };
  const text = (id: string) => words(page.find(id));
  const newToken = () => page.find<HTMLButtonElement>('scim-new-token');
  const issue = async (name: string, answer: unknown) => {
    await page.click(newToken());
    typeInto(overlay()!.querySelector('#scim-token-name'), name);
    await page.answer();
    submitForm(overlay()!.querySelector('#scim-token-form'));
    return page.answer({ [`POST ${TOKENS}`]: answer });
  };

  afterEach(() => closePage(page));

  it('shows an admin the base URL, the roles and the tokens, and nothing to change', async () => {
    await open('ADMIN');
    expect(text('scim-base-url')).toBe('https://tinfirm.example.com/scim/v2');
    expect(text('scim-default-role')).toContain('Member, or Viewer while every seat is taken');
    expect(text('scim-role-source')).toContain('Your identity provider decides them');
    expect(text('scim-token-k1')).toMatch(/^Entra ID Used .* by Olga Owner$/);
    expect(text('scim-token-k0')).toContain('Revoked · Never used');
    expect(text('scim-guides')).toContain('Microsoft Entra ID');
    expect(newToken()).toBeNull();
    expect(page.el.querySelector('[aria-label="Revoke Entra ID"]')).toBeNull();
    expect(page.el.textContent).toContain('An owner issues and revokes them.');
  });

  it('says what is missing when the deployment does not allow it', async () => {
    await open('OWNER', { ...ENABLED, enabled: false }, []);
    expect(text('scim-not-enabled')).toContain('companies[].scim.enabled');
    expect(newToken()!.disabled).toBe(true);
    expect(text('scim-no-tokens')).toBe('No token yet');
  });

  it('issues none without the licence, but still revokes one', async () => {
    await open('OWNER', { ...ENABLED, licensed: false }, [ENTRA]);
    expect(text('scim-not-licensed')).toContain('Enterprise');
    expect(newToken()!.disabled).toBe(true);
    expect(page.button('Revoke Entra ID').disabled).toBe(false);
  });

  it('issues no third token while two work', async () => {
    await open('OWNER', ENABLED, [ENTRA, { ...ENTRA, id: 'k2', name: 'Okta' }]);
    expect(newToken()!.disabled).toBe(true);
  });

  it('issues a token and shows it once', async () => {
    await open('OWNER', ENABLED, [ENTRA]);
    const secret = `tfs_${'a'.repeat(43)}`;
    const [request] = await issue('Okta', {
      token: { id: 'k2', name: 'Okta', createdAt: '2026-10-23T10:00:00Z' },
      secret,
    });
    expect(request.request.body).toEqual({ name: 'Okta', expiresAt: null });
    expect(text('scim-secret')).toBe(secret);
    expect(text('scim-token-once')).toContain('not shown again');

    await page.click(page.button('I have copied it'));
    expect(page.find('scim-secret')).toBeNull();
    expect(text('scim-token-k2')).toContain('Okta Never used');
  });

  it('revokes one after a question', async () => {
    await open('OWNER', ENABLED, [ENTRA]);
    expect(await page.click(page.button('Revoke Entra ID'))).toEqual([]);
    await page.click(page.button('Revoke'), { [`DELETE ${TOKENS}/k1`]: null });
    expect(page.notify.success).toHaveBeenCalledWith(
      'Entra ID revoked',
      'Requests with it are refused.',
    );
    expect(text('scim-token-k1')).toContain('Revoked');
  });

  it('words a refused issue', async () => {
    await open('OWNER', ENABLED, []);
    await issue('Third', new Refuse(409, 'SCIM_TOKEN_LIMIT'));
    expect(text('scim-token-panel')).toContain('Two SCIM tokens work already');
  });
});
