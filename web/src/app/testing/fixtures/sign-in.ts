import type { CompanySignInProvider } from '../../api/generated/models';

/** A company's own OIDC provider, whose people are Members. */
export function anOidcProvider(
  overrides: Partial<CompanySignInProvider> = {},
): CompanySignInProvider {
  return {
    id: 'acmesso',
    name: 'Acme SSO',
    kind: 'OIDC',
    through: 'COMPANY',
    role: 'MEMBER',
    roleSource: 'APP',
    emailDomains: ['acme.example'],
    directLink: 'https://tinfirm.example.com/login?provider=acmesso',
    ...overrides,
  };
}

/** A SAML provider that decides the roles, and whose metadata could not be read last time. */
export function aSamlProvider(
  overrides: Partial<CompanySignInProvider> = {},
): CompanySignInProvider {
  return {
    id: 'entra',
    name: 'Entra ID',
    kind: 'SAML',
    through: 'COMPANY',
    role: 'MEMBER',
    roleSource: 'IDP',
    roleClaim: 'http://schemas.microsoft.com/ws/2008/06/identity/claims/role',
    roleMap: { admin: ['Tinfirm.Admin'], member: ['Tinfirm.Member'], viewer: [] },
    emailDomains: [],
    directLink: 'https://tinfirm.example.com/login?provider=entra',
    saml: {
      spEntityId: 'https://tinfirm.example.com/saml2/service-provider-metadata/entra',
      acsUrl: 'https://tinfirm.example.com/login/saml2/sso/entra',
      spMetadataUrl: 'https://tinfirm.example.com/saml2/service-provider-metadata/entra',
      startUrl: 'https://tinfirm.example.com/saml2/authenticate/entra',
      idpEntityId: 'https://sts.windows.net/tenant/',
      metadataSource: 'login.microsoftonline.com',
      metadataReadAt: '2026-10-24T06:00:00Z',
      lastError: 'unreachable',
      lastErrorAt: '2026-10-24T07:00:00Z',
      idpCertificates: [
        {
          subject: 'CN=Microsoft Azure Federated SSO Certificate',
          sha256: 'ab'.repeat(32),
          notAfter: '2029-01-01T00:00:00Z',
        },
      ],
      spCertificates: [
        { subject: 'CN=tinfirm', sha256: 'cd'.repeat(32), notAfter: '2026-11-01T00:00:00Z' },
      ],
    },
    ...overrides,
  };
}
