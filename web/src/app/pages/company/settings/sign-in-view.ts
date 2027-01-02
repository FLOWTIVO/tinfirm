import type {
  CertificateInfo,
  CompanySignInProvider,
  CompanySignInRoleMap,
  Role,
  SamlProviderDetails,
  ScimStatus,
  ScimToken,
} from '../../../api/generated/models';
import { joinWords } from '../../../shared/words';
import { needsEdition, type Standing } from './settings-view';

/** The words of how people get in (ADR-0086, ADR-0087), tested as tables. */

/** The guides for the SAML identity providers (ADR-0086, decision 16). */
export const SAML_GUIDES: readonly { label: string; href: string }[] = [
  { label: 'Microsoft Entra ID', href: 'https://docs.tinfirm.com/admin-guide/saml-entra-id/' },
  { label: 'Okta', href: 'https://docs.tinfirm.com/admin-guide/saml-okta/' },
  { label: 'AD FS', href: 'https://docs.tinfirm.com/admin-guide/saml-adfs/' },
];

/** The guides for the identity providers SCIM is tested with (ADR-0087 decision 13). */
export const SCIM_GUIDES: readonly { label: string; href: string }[] = [
  { label: 'Microsoft Entra ID', href: 'https://docs.tinfirm.com/admin-guide/scim-entra-id/' },
  { label: 'Okta', href: 'https://docs.tinfirm.com/admin-guide/scim-okta/' },
];

const ROLE_WORDS: Record<Role, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  MEMBER: 'Member',
  VIEWER: 'Viewer',
};

/** What a failed read of the IdP's metadata means, in the page's words. */
const METADATA_ERRORS: Record<string, string> = {
  unreachable: 'The metadata could not be fetched or read.',
  invalid: 'The document is not SAML metadata.',
  no_idp: 'The document holds no usable identity provider.',
  expired: 'The document’s validUntil has passed.',
  too_large: 'The document is over 1 MiB.',
  entity_id_changed:
    'Metadata refused: the document names another identity provider than the one first read. Set _ENTITY_ID to accept it.',
  entity_id_in_use:
    'Metadata refused: the document names the identity provider of another sign-in provider.',
};

export function metadataError(saml: SamlProviderDetails): string {
  return METADATA_ERRORS[saml.lastError ?? ''] ?? 'The metadata could not be read.';
}

const DAY = 24 * 3600 * 1000;
/** From this many days before a certificate ends, the page warns. */
const WARN_DAYS = 30;

/** Whether a certificate ends within {@link WARN_DAYS} of now, or has ended. */
export function certificateEndsSoon(certificate: CertificateInfo, now: Date = new Date()): boolean {
  return new Date(certificate.notAfter).getTime() - now.getTime() < WARN_DAYS * DAY;
}

/** Every certificate of a provider, the identity provider's first. */
export function certificatesOf(
  saml: SamlProviderDetails,
): { readonly side: string; readonly certificate: CertificateInfo }[] {
  return [
    ...saml.idpCertificates.map((certificate) => ({ side: 'IdP', certificate })),
    ...saml.spCertificates.map((certificate) => ({ side: 'Tinfirm', certificate })),
  ];
}

/** "makes members from acme.com": whom a provider lets in. */
export function makesMembers(provider: CompanySignInProvider): string {
  if (provider.through === 'CLAIM') return 'makes members through its claim';
  return provider.emailDomains.length > 0
    ? `makes members from ${joinWords(provider.emailDomains)}`
    : 'makes members at their first sign-in';
}

/** A provider in the list: what is wrong with it, its kind and whom it lets in. */
export function providerStanding(
  provider: CompanySignInProvider,
  samlServed: boolean,
  now: Date = new Date(),
): Standing {
  const text = `${provider.kind} · ${makesMembers(provider)}`;
  const { saml } = provider;
  if (provider.kind === 'SAML' && !samlServed) {
    return { state: { tone: 'warn', text: needsEdition('SAML') }, text };
  }
  if (saml?.lastError) return { state: { tone: 'fail', text: 'Metadata not read' }, text };
  if (saml && certificatesOf(saml).some((c) => certificateEndsSoon(c.certificate, now))) {
    return { state: { tone: 'warn', text: 'A certificate ends soon' }, text };
  }
  return { text };
}

/** Who decides a member's role, in a few words and in full. */
export function rolesOf(provider: CompanySignInProvider): { short: string; full: string } {
  if (provider.roleSource === 'IDP') {
    return {
      short: 'Given at every sign-in',
      full: `${provider.name} decides them at every sign-in, from ${provider.roleClaim ?? 'its claim'}. They are not changed here.`,
    };
  }
  if (provider.through === 'CLAIM') {
    return {
      short: 'Given once, by its claim',
      full: 'A new member gets the role that the claim maps to, once. It is changed here after.',
    };
  }
  return {
    short: `New members are ${ROLE_WORDS[provider.role]}s`,
    full: `A new member is ${provider.role === 'ADMIN' || provider.role === 'OWNER' ? 'an' : 'a'} ${ROLE_WORDS[provider.role]}. It is changed here after.`,
  };
}

/** The claim's values that give each role here, the roles that have any, highest first. */
export function roleMapEntries(
  map: CompanySignInRoleMap | null | undefined,
): { role: string; values: string[] }[] {
  return [
    { role: 'Admin', values: map?.admin ?? [] },
    { role: 'Member', values: map?.member ?? [] },
    { role: 'Viewer', values: map?.viewer ?? [] },
  ].filter((entry) => entry.values.length > 0);
}

// --- SCIM -----------------------------------------------------------------------------------------

/** At most two active tokens a company: the next one is issued before the old one is revoked. */
export const MAX_ACTIVE_SCIM_TOKENS = 2;

/** Whether a token still works: not revoked and not expired. */
export function scimTokenActive(token: ScimToken, now: Date = new Date()): boolean {
  return (
    !token.revokedAt && (!token.expiresAt || new Date(token.expiresAt).getTime() > now.getTime())
  );
}

/** Whether an identity provider adds and removes members now, or what it still needs. */
export function scimStanding(
  status: ScimStatus,
  tokens: readonly ScimToken[] | undefined,
  now: Date = new Date(),
): Standing {
  if (!status.enabled) return { text: 'Not allowed by whoever runs this Tinfirm' };
  if (!status.licensed) return { text: needsEdition('SCIM') };
  const active = tokens?.filter((token) => scimTokenActive(token, now));
  if (active?.length === 0) return { text: 'No token works yet' };
  const text = 'Adds and removes members by itself';
  return active?.some((token) => token.lastUsedAt)
    ? { state: { tone: 'good', text: 'Working' }, text }
    : { text };
}

/** "Member, or Viewer while every seat is taken": the role of a person whose request names none. */
export function newMemberRole(role: Role): string {
  return role === 'VIEWER' ? 'Viewer' : `${ROLE_WORDS[role]}, or Viewer while every seat is taken`;
}
