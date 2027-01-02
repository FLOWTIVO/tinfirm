import type {
  CompanySignInProvider,
  SamlProviderDetails,
  ScimStatus,
  ScimToken,
} from '../../../api/generated/models';
import { aSamlProvider, anOidcProvider } from '../../../testing/fixtures';
import {
  certificateEndsSoon,
  makesMembers,
  metadataError,
  newMemberRole,
  providerStanding,
  roleMapEntries,
  rolesOf,
  scimStanding,
  scimTokenActive,
} from './sign-in-view';

const NOW = new Date('2026-10-24T00:00:00Z');
const provider = (overrides: Partial<CompanySignInProvider> = {}) => ({
  ...anOidcProvider(),
  ...overrides,
});
const saml = (overrides: Partial<SamlProviderDetails> = {}): CompanySignInProvider => {
  const entra = aSamlProvider();
  return { ...entra, saml: { ...entra.saml!, ...overrides } };
};
const certificate = (notAfter: string) => ({ subject: 'CN=x', sha256: 'x', notAfter });
const LASTING = [certificate('2029-01-01T00:00:00Z')];

describe('certificateEndsSoon', () => {
  it.each([
    ['2026-10-01T00:00:00Z', true],
    ['2026-11-01T00:00:00Z', true],
    ['2027-11-01T00:00:00Z', false],
  ])('a certificate that ends on %s: %s', (notAfter, soon) => {
    expect(certificateEndsSoon(certificate(notAfter), NOW)).toBe(soon);
  });
});

describe('providerStanding', () => {
  it('says whom a provider lets in', () => {
    expect(providerStanding(provider(), true, NOW)).toEqual({
      text: 'OIDC · makes members from acme.example',
    });
    expect(makesMembers(provider({ emailDomains: [] }))).toBe(
      'makes members at their first sign-in',
    );
    expect(makesMembers(provider({ through: 'CLAIM' }))).toBe('makes members through its claim');
  });

  it.each([
    [
      'the licence, before anything else',
      saml({ lastError: 'invalid' }),
      false,
      'warn',
      'Needs Enterprise',
    ],
    [
      'metadata that could not be read',
      saml({ lastError: 'invalid' }),
      true,
      'fail',
      'Metadata not read',
    ],
    [
      'a certificate about to end',
      saml({
        lastError: undefined,
        idpCertificates: LASTING,
        spCertificates: [certificate('2026-11-01T00:00:00Z')],
      }),
      true,
      'warn',
      'A certificate ends soon',
    ],
  ] as const)('leads with %s', (_, of, served, tone, text) => {
    expect(providerStanding(of, served, NOW).state).toEqual({ tone, text });
  });

  it('says nothing more of a SAML provider that works', () => {
    const works = saml({ lastError: undefined, idpCertificates: LASTING, spCertificates: LASTING });
    expect(providerStanding(works, true, NOW).state).toBeUndefined();
  });
});

describe('rolesOf', () => {
  it('says who decides a role, and where it changes', () => {
    expect(rolesOf(provider()).short).toBe('New members are Members');
    expect(rolesOf(provider({ role: 'ADMIN' })).full).toBe(
      'A new member is an Admin. It is changed here after.',
    );
    expect(rolesOf(provider({ through: 'CLAIM' })).short).toBe('Given once, by its claim');
    const byProvider = rolesOf(provider({ roleSource: 'IDP', roleClaim: 'groups' }));
    expect(byProvider.short).toBe('Given at every sign-in');
    expect(byProvider.full).toContain('from groups. They are not changed here.');
  });

  it('lists the roles that have a value of the claim, highest first', () => {
    expect(roleMapEntries({ admin: ['a'], member: ['b', 'c'], viewer: [] })).toEqual([
      { role: 'Admin', values: ['a'] },
      { role: 'Member', values: ['b', 'c'] },
    ]);
    expect(roleMapEntries(null)).toEqual([]);
  });
});

describe('metadataError', () => {
  it('says what a failed read means, also for a reason it does not know', () => {
    expect(metadataError(saml({ lastError: 'too_large' }).saml!)).toBe(
      'The document is over 1 MiB.',
    );
    expect(metadataError(saml({ lastError: 'new' as never }).saml!)).toBe(
      'The metadata could not be read.',
    );
  });
});

describe('SCIM', () => {
  const STATUS: ScimStatus = {
    enabled: true,
    licensed: true,
    baseUrl: 'https://tinfirm.example.com/scim/v2',
    defaultRole: 'MEMBER',
    roleSource: 'IDP',
  };
  const token = (overrides: Partial<ScimToken> = {}): ScimToken => ({
    id: 'k1',
    name: 'Entra ID',
    createdAt: '2026-10-01T10:00:00Z',
    ...overrides,
  });
  const REVOKED = token({ revokedAt: '2026-10-02T10:00:00Z' });

  it('counts a token as working until it is revoked or expires', () => {
    expect(scimTokenActive(token(), NOW)).toBe(true);
    expect(scimTokenActive(REVOKED, NOW)).toBe(false);
    expect(scimTokenActive(token({ expiresAt: '2026-10-01T00:00:00Z' }), NOW)).toBe(false);
  });

  it('says whether it works, or what it still needs', () => {
    expect(scimStanding({ ...STATUS, enabled: false }, [], NOW).text).toBe(
      'Not allowed by whoever runs this Tinfirm',
    );
    expect(scimStanding({ ...STATUS, licensed: false }, [token()], NOW).text).toBe(
      'Needs Enterprise',
    );
    expect(scimStanding(STATUS, [REVOKED], NOW).text).toBe('No token works yet');
    const text = 'Adds and removes members by itself';
    expect(scimStanding(STATUS, undefined, NOW)).toEqual({ text });
    expect(scimStanding(STATUS, [token()], NOW)).toEqual({ text });
    const used = token({ lastUsedAt: '2026-10-22T09:00:00Z' });
    expect(scimStanding(STATUS, [used], NOW)).toEqual({
      state: { tone: 'good', text: 'Working' },
      text,
    });
  });

  it('names the role of a new member, and what a full licence does to it', () => {
    expect(newMemberRole('VIEWER')).toBe('Viewer');
    expect(newMemberRole('MEMBER')).toBe('Member, or Viewer while every seat is taken');
  });
});
