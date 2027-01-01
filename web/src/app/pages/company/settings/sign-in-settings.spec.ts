import type { CompanySignIn, ScimStatus, ScimToken } from '../../../api/generated/models';
import { aSamlProvider, anOidcProvider } from '../../../testing/fixtures';
import { closePage, type OpenPage } from '../../../testing/open-page';
import { Refuse } from '../../../testing/serve';
import { openSection } from '../../../testing/settings-section';
import { words } from '../../../testing/words';
import { SignInProvider } from './sign-in-provider';
import { SignInSettings } from './sign-in-settings';

const SIGN_IN = 'GET /api/companies/c1/sign-in';
const SCIM = 'GET /api/companies/c1/scim';
const TOKENS = 'GET /api/companies/c1/scim/tokens';
const SCIM_OFF: ScimStatus = {
  enabled: false,
  licensed: true,
  baseUrl: 'https://tinfirm.example.com/scim/v2',
  defaultRole: 'MEMBER',
  roleSource: 'APP',
};
const USED: ScimToken = {
  id: 'k1',
  name: 'Entra ID',
  createdAt: '2026-10-01T10:00:00Z',
  lastUsedAt: '2026-10-22T09:00:00Z',
};

describe('SignInSettings', () => {
  let page: OpenPage<SignInSettings>;

  const open = async (signIn: unknown, scim: unknown = SCIM_OFF, tokens: ScimToken[] = []) => {
    page = await openSection(SignInSettings, 'sign-in', {
      [SIGN_IN]: signIn,
      [SCIM]: scim,
      [TOKENS]: { items: tokens },
    });
  };

  afterEach(() => closePage(page));

  it('lists each provider with how it stands, each a page of its own', async () => {
    await open({ providers: [anOidcProvider(), aSamlProvider()], samlServed: true });
    expect(words(page.find('sign-in-provider-acmesso'))).toBe(
      'Acme SSO OIDC · makes members from acme.example',
    );
    expect(words(page.find('sign-in-provider-entra'))).toContain('Metadata not read');
    expect(page.find('sign-in-provider-entra')!.getAttribute('href')).toBe(
      '/c/c1/settings/sign-in/providers/entra',
    );
  });

  it('says that no provider makes members, and that SCIM is not allowed', async () => {
    await open({ providers: [], samlServed: false });
    expect(words(page.find('sign-in-no-providers'))).toContain(
      'None makes members of this company.',
    );
    expect(words(page.find('scim'))).toBe('SCIM Not allowed by whoever runs this Tinfirm');
    expect(page.find('scim')!.getAttribute('href')).toBe('/c/c1/settings/sign-in/scim');
  });

  it('says that SCIM works once a token was used', async () => {
    await open({ providers: [], samlServed: false }, { ...SCIM_OFF, enabled: true }, [USED]);
    expect(words(page.find('scim'))).toContain('Working · Adds and removes members by itself');
  });

  it('shows what it could read when the rest fails, and reads that again', async () => {
    await open(new Refuse(500, 'INTERNAL'));
    expect(page.find('scim')).not.toBeNull();
    await page.click(page.button('Try again'), {
      [SIGN_IN]: { providers: [anOidcProvider()], samlServed: false },
    });
    expect(page.find('sign-in-provider-acmesso')).not.toBeNull();
  });
});

describe('SignInProvider', () => {
  let page: OpenPage<SignInProvider>;

  const open = async (signIn: CompanySignIn, providerId: string) => {
    page = await openSection(
      SignInProvider,
      'sign-in/providers/:providerId',
      { [SIGN_IN]: signIn, [SCIM]: SCIM_OFF, [TOKENS]: { items: [] } },
      { inputs: { providerId } },
    );
  };

  afterEach(() => closePage(page));

  it('shows an OIDC provider’s link and its roles', async () => {
    await open({ providers: [anOidcProvider()], samlServed: false }, 'acmesso');
    expect(words(page.el.querySelector('h1, h2'))).toBe('Acme SSO');
    expect(words(page.find('provider-link'))).toBe(
      'https://tinfirm.example.com/login?provider=acmesso',
    );
    expect(words(page.find('sign-in-roles'))).toContain('New members are Members');
    expect(page.find('saml-acs-url')).toBeNull();
    expect(page.find('saml-guides')).toBeNull();
    expect(page.find('sign-in-through-claim')).toBeNull();
  });

  it('says when it fills the company through its claim, with the values of each role', async () => {
    const group = anOidcProvider({
      id: 'groupsso',
      through: 'CLAIM',
      roleSource: 'IDP',
      roleClaim: 'groups',
      roleMap: { admin: ['acme-admins'], member: ['acme-users', 'acme-engineers'], viewer: [] },
      emailDomains: [],
    });
    await open({ providers: [group], samlServed: false }, 'groupsso');
    expect(words(page.find('sign-in-through-claim'))).toContain('Its claim “groups” names');
    const roles = words(page.find('sign-in-roles'));
    expect(roles).toContain('Admin acme-admins');
    expect(roles).toContain('Member acme-users, acme-engineers');
    expect(roles).not.toContain('Viewer');
  });

  it('shows what a SAML provider’s admin needs, and how its metadata stands', async () => {
    await open({ providers: [aSamlProvider()], samlServed: true }, 'entra');
    expect(words(page.find('saml-entity-id'))).toContain('service-provider-metadata/entra');
    expect(words(page.find('saml-acs-url'))).toContain('/login/saml2/sso/entra');
    expect(words(page.find('saml-start-url'))).toContain('/saml2/authenticate/entra');
    expect(page.find('saml-download')?.getAttribute('href')).toBe(
      'https://tinfirm.example.com/saml2/service-provider-metadata/entra',
    );
    expect(words(page.find('saml-metadata-error'))).toContain('could not be fetched');
    expect(words(page.find('saml-certificates'))).toContain('One ends soon');
    expect(words(page.find('saml-certificates'))).toContain('Tinfirm CN=tinfirm');
    expect(words(page.find('saml-idp'))).toContain('From login.microsoftonline.com');
    expect(words(page.find('saml-guides'))).toContain('AD FS');
    expect(page.find('saml-not-licensed')).toBeNull();
  });

  it('says that SAML needs an Enterprise licence', async () => {
    await open({ providers: [aSamlProvider()], samlServed: false }, 'entra');
    expect(words(page.find('saml-not-licensed'))).toContain('SAML needs an Enterprise licence');
  });

  it('says when no provider has the address', async () => {
    await open({ providers: [anOidcProvider()], samlServed: false }, 'gone');
    expect(words(page.find('provider-missing'))).toBe('No identity provider has this address.');
  });
});
