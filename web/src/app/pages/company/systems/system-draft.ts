import type {
  ExternalSystem,
  Network,
  SecurityLevel,
  SlackSystemSettings,
  SystemCreateRequest,
  SystemKind,
  SystemUpdateRequest,
  WebhookSignatureSettings,
  WebhookSystemSettings,
} from '../../../api/generated/models';
import { readsOnInterval, systemKind } from './system-kinds';
import type { WebhookScheme } from './webhook/webhook-secret';

/** What the form of a system holds, and what of it a registration or a change sends. */

export type Transport = NonNullable<SlackSystemSettings['transport']>;

/** What is typed; a change starts from the system as it is. */
export interface SystemModel {
  kind: SystemKind;
  name: string;
  baseUrl: string;
  authHeader: string;
  /** Slack: how its events arrive (package 5, §5.1). */
  transport: Transport;
  /** Teams: the tenant and the Azure Bot's Microsoft App ID, fixed once registered. */
  tenantId: string;
  appId: string;
  /** Webhook: how the sender proves a delivery is theirs, its header, and its deliveries a minute. */
  scheme: WebhookScheme;
  secretHeader: string;
  /** Webhook, BODY_SIGNATURE (ADR-0136): where the sender puts its signature, its id and its time. */
  signatureHeader: string;
  signatureEncoding: SignatureEncoding;
  signaturePrefix: string;
  deliveryIdHeader: string;
  signatureTimestamp: string;
  maxPerMinute: string;
  /** A tracker's poll interval in seconds, as typed; empty keeps the default. Named as the API names it. */
  pollIntervalSeconds: string;
  /** An MCP server's: false when it checks no credential, so runs need no account there (ADR-0071). */
  accountsRequired: boolean;
  /** A company MCP server's: the key of the operator's network it is reached through; empty for none (ADR-0122). */
  network: string;
  /** Which models may read what it answers (ADR-0131): Standard, Confidential or Restricted. */
  securityLevel: SecurityLevel;
}

export type SignatureEncoding = NonNullable<WebhookSignatureSettings['encoding']>;

const EMPTY: Omit<SystemModel, 'kind'> = {
  name: '',
  baseUrl: '',
  authHeader: '',
  transport: 'EVENTS_API',
  tenantId: '',
  appId: '',
  scheme: 'STANDARD',
  secretHeader: '',
  signatureHeader: '',
  signatureEncoding: 'HEX',
  signaturePrefix: '',
  deliveryIdHeader: '',
  signatureTimestamp: '',
  maxPerMinute: '',
  pollIntervalSeconds: '',
  accountsRequired: true,
  network: '',
  securityLevel: 'STANDARD',
};

/** A webhook's schemes (package 5, §5.12; ADR-0136): the secret header is the weakest, and says so. */
export const SCHEMES: readonly { value: WebhookScheme; label: string; description: string }[] = [
  {
    value: 'STANDARD',
    label: 'Signed (Standard Webhooks)',
    description:
      'The sender signs each delivery with the secret, with its time. A captured delivery cannot be changed, and is refused after 5 minutes.',
  },
  {
    value: 'BODY_SIGNATURE',
    label: 'Signed the sender’s own way',
    description:
      'For a sender such as Linear, PagerDuty, Sentry or Shopify: it signs each delivery’s body with the secret (HMAC-SHA256), and puts the signature in a header of its own.',
  },
  {
    value: 'SECRET_HEADER',
    label: 'Secret in a header (weaker)',
    description:
      'For a sender that cannot sign: the secret itself goes in a header. Whoever captures one delivery can send any until the secret is rotated, and an old one can be sent again.',
  },
];

/** A name to start with, where a kind is a product people know by it. */
const NAMES: Partial<Record<SystemKind, string>> = {
  JIRA_DC: 'Jira',
  JIRA_CLOUD: 'Jira',
  LINEAR: 'Linear',
  GITHUB: 'GitHub',
  GITLAB: 'GitLab',
  BITBUCKET_CLOUD: 'Bitbucket',
  BITBUCKET_DC: 'Bitbucket',
  SLACK: 'Slack',
  TEAMS: 'Teams',
};

/** What the form of a new system of the kind starts with. */
export function newModel(kind: SystemKind): SystemModel {
  return { ...EMPTY, kind, name: NAMES[kind] ?? '' };
}

/** What the form of a change starts with: the system as it is. */
export function modelOf(system: ExternalSystem): SystemModel {
  const { chat, webhook } = system;
  return {
    kind: system.kind,
    name: system.name,
    baseUrl: system.baseUrl ?? '',
    authHeader: system.authHeader ?? '',
    transport: chat?.transport ?? 'EVENTS_API',
    tenantId: chat?.tenantId ?? '',
    appId: chat?.appId ?? '',
    scheme: webhook?.scheme ?? 'STANDARD',
    secretHeader: webhook?.secretHeader ?? '',
    ...signatureFields(webhook?.signature),
    maxPerMinute: webhook?.maxPerMinute != null ? String(webhook.maxPerMinute) : '',
    pollIntervalSeconds:
      system.pollIntervalSeconds != null ? String(system.pollIntervalSeconds) : '',
    accountsRequired: system.accountsRequired,
    network: system.network?.key ?? '',
    securityLevel: system.securityLevel,
  };
}

/**
 * Where senders people use put their signature, as their documentation says (read on 2026-12-30):
 * picking one fills the fields in.
 */
export const SENDERS: readonly { name: string; signature: WebhookSignatureSettings }[] = [
  {
    name: 'Linear',
    signature: {
      header: 'Linear-Signature',
      encoding: 'HEX',
      deliveryIdHeader: 'Linear-Delivery',
      timestamp: '/webhookTimestamp',
    },
  },
  {
    name: 'PagerDuty',
    signature: {
      header: 'X-PagerDuty-Signature',
      encoding: 'HEX',
      prefix: 'v1=',
      deliveryIdHeader: 'X-Webhook-Id',
    },
  },
  {
    name: 'Sentry',
    signature: {
      header: 'Sentry-Hook-Signature',
      encoding: 'HEX',
      deliveryIdHeader: 'Request-ID',
    },
  },
  {
    name: 'Shopify',
    signature: {
      header: 'X-Shopify-Hmac-Sha256',
      encoding: 'BASE64',
      deliveryIdHeader: 'X-Shopify-Webhook-Id',
    },
  },
];

/** The ways a signature's bytes are written. */
export const SIGNATURE_ENCODINGS: readonly { value: SignatureEncoding; label: string }[] = [
  { value: 'HEX', label: 'hex' },
  { value: 'BASE64', label: 'base64' },
];

/** What may stand before a signature: commas and spaces stand between several. */
export const SIGNATURE_PREFIX_PATTERN = /^[!-+.-~-]{1,32}$/;

/** The fields of a sender's signature, from the settings the system has; empty for none. */
export function signatureFields(
  signature: WebhookSignatureSettings | null | undefined,
): Pick<
  SystemModel,
  | 'signatureHeader'
  | 'signatureEncoding'
  | 'signaturePrefix'
  | 'deliveryIdHeader'
  | 'signatureTimestamp'
> {
  return {
    signatureHeader: signature?.header ?? '',
    signatureEncoding: signature?.encoding ?? 'HEX',
    signaturePrefix: signature?.prefix ?? '',
    deliveryIdHeader: signature?.deliveryIdHeader ?? '',
    signatureTimestamp: signature?.timestamp ?? '',
  };
}

/** What the fields say, as the API takes it: a blank one as none. */
function signatureSettings(m: SystemModel): WebhookSignatureSettings {
  return {
    header: m.signatureHeader.trim(),
    encoding: m.signatureEncoding,
    prefix: m.signaturePrefix.trim() || null,
    deliveryIdHeader: m.deliveryIdHeader.trim() || null,
    timestamp: m.signatureTimestamp.trim() || null,
  };
}

function sameSignature(
  a: WebhookSignatureSettings,
  b: WebhookSignatureSettings | null | undefined,
): boolean {
  return JSON.stringify(signatureFields(a)) === JSON.stringify(signatureFields(b));
}

/** A GUID, as Entra and the Azure Bot write a tenant and an app id. */
export const GUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** Slack's two ways for events to arrive, with what each needs (package 5, §5.1). */
export const TRANSPORTS: readonly { value: Transport; label: string; description: string }[] = [
  {
    value: 'EVENTS_API',
    label: 'Events API',
    description:
      'Slack posts each event to Tinfirm, signed with the app’s signing secret. Tinfirm must be reachable from the internet.',
  },
  {
    value: 'SOCKET_MODE',
    label: 'Socket Mode',
    description:
      'Tinfirm opens a connection to Slack with an app-level token. Nothing reaches in: for a Tinfirm behind a firewall.',
  },
];

/** Messages for the problems of a registration or a change, in the words of the form. */
export const SYSTEM_FORM_MESSAGES: Record<string, string> = {
  'status:403': 'Only owners and admins can register or change the company’s systems.',
};

/** What a change sends: only what differs, so an unchanged field is never audited. */
export function systemChanges(m: SystemModel, system: ExternalSystem): SystemUpdateRequest {
  const body: SystemUpdateRequest = {};
  if (m.name.trim() !== system.name) body.name = m.name.trim();
  if (system.kind === 'MCP' && movesBaseUrl(m, system)) body.baseUrl = m.baseUrl.trim();
  if (changesFeedUrl(m, system)) body.baseUrl = m.baseUrl.trim();
  // Blank is none: the server is reached directly again.
  if (system.kind === 'MCP' && reroutes(m, system)) body.network = m.network;
  if (system.kind === 'MCP' && m.authHeader.trim() !== (system.authHeader ?? '')) {
    body.authHeader = m.authHeader.trim();
  }
  if (system.kind === 'MCP' && m.accountsRequired !== system.accountsRequired) {
    body.accountsRequired = m.accountsRequired;
  }
  if (m.securityLevel !== system.securityLevel) body.securityLevel = m.securityLevel;
  if (system.kind === 'SLACK' && m.transport !== system.chat?.transport) {
    body.slack = { transport: m.transport };
  }
  if (system.kind === 'WEBHOOK' && system.webhook) {
    const webhook: WebhookSystemSettings = {};
    if (m.scheme !== system.webhook.scheme) webhook.scheme = m.scheme;
    const header = m.scheme === 'SECRET_HEADER' ? m.secretHeader.trim() : '';
    if (header && header !== (system.webhook.secretHeader ?? '')) webhook.secretHeader = header;
    if (m.scheme === 'BODY_SIGNATURE') {
      const signature = signatureSettings(m);
      if (!sameSignature(signature, system.webhook.signature)) webhook.signature = signature;
    }
    const max = m.maxPerMinute.trim() ? Number(m.maxPerMinute) : null;
    if (max !== null && max !== system.webhook.maxPerMinute) webhook.maxPerMinute = max;
    if (Object.keys(webhook).length) body.webhook = webhook;
  }
  const poll = m.pollIntervalSeconds.trim();
  if (readsOnInterval(system.kind) && poll && Number(poll) !== system.pollIntervalSeconds) {
    body.pollIntervalSeconds = Number(poll);
  }
  return body;
}

/**
 * Whether the change gives an MCP server a new endpoint (ADR-0079): the address typed, without its
 * trailing slashes as the server stores it, differs from the one it has; or it is reached through
 * another network, or through none any more (ADR-0122), which no token of before reaches either.
 */
export function movesEndpoint(m: SystemModel, system: ExternalSystem): boolean {
  return movesBaseUrl(m, system) || reroutes(m, system);
}

function movesBaseUrl(m: SystemModel, system: ExternalSystem): boolean {
  const typed = m.baseUrl.trim().replace(/\/+$/, '');
  return system.kind === 'MCP' && typed !== '' && typed !== (system.baseUrl ?? '');
}

/**
 * Whether the change gives a feed another URL (ADR-0129): kept as typed, a trailing slash or a query
 * included. Another URL is another feed, whose first read only notes what it lists.
 */
export function changesFeedUrl(m: SystemModel, system: ExternalSystem): boolean {
  const typed = m.baseUrl.trim();
  return system.kind === 'FEED' && typed !== '' && typed !== (system.baseUrl ?? '');
}

/**
 * Whether the change removes a feed's token (ADR-0129): it is sent only to the host it was stored for,
 * so a URL of another scheme, host or port loses it.
 */
export function losesFeedToken(m: SystemModel, system: ExternalSystem): boolean {
  if (!system.feedToken || !changesFeedUrl(m, system)) return false;
  try {
    return new URL(m.baseUrl.trim()).origin !== new URL(system.baseUrl ?? '').origin;
  } catch {
    // Not a URL yet: the field's own error says so.
    return false;
  }
}

/** Whether the change reaches an MCP server through another network, or through none (ADR-0122). */
function reroutes(m: SystemModel, system: ExternalSystem): boolean {
  return system.kind === 'MCP' && m.network !== (system.network?.key ?? '');
}

/** A choice of the network select: directly, a declared network, or one no longer declared. */
export interface NetworkChoice {
  value: string;
  label: string;
}

/**
 * What the network select offers a company MCP server (ADR-0122): directly, each network the
 * deployment declares for the company, and the server's own network when the deployment no longer
 * declares it, so that the form shows it as it is. Empty when there is nothing to choose.
 */
export function networkChoices(
  networks: readonly Network[],
  current: ExternalSystem['network'],
): NetworkChoice[] {
  const choices: NetworkChoice[] = networks.map((n) => ({ value: n.key, label: n.name }));
  if (current && !networks.some((n) => n.key === current.key)) {
    choices.push({
      value: current.key,
      label: `${current.key} (no longer declared: nothing is sent)`,
    });
  }
  return choices.length ? [{ value: '', label: 'Directly, without a network' }, ...choices] : [];
}

/** A create's body: only the fields the kind takes; never a handle, which the server makes. */
export function createBody(m: SystemModel, kind: SystemKind): SystemCreateRequest {
  const info = systemKind(kind);
  const body: SystemCreateRequest = { name: m.name.trim(), kind };
  if (m.securityLevel !== 'STANDARD') body.securityLevel = m.securityLevel;
  if (info.baseUrl) body.baseUrl = m.baseUrl.trim();
  if (info.authHeader && !m.accountsRequired) body.accountsRequired = false;
  else if (info.authHeader && m.authHeader.trim()) body.authHeader = m.authHeader.trim();
  if (kind === 'MCP' && m.network) body.network = m.network;
  if (kind === 'SLACK') body.slack = { transport: m.transport };
  if (kind === 'TEAMS') body.teams = { tenantId: m.tenantId.trim(), appId: m.appId.trim() };
  if (kind === 'WEBHOOK') {
    // The mapping is set on the system's page, against a sample delivery.
    body.webhook = { scheme: m.scheme, mapping: {} };
    if (m.scheme === 'SECRET_HEADER' && m.secretHeader.trim()) {
      body.webhook.secretHeader = m.secretHeader.trim();
    }
    if (m.scheme === 'BODY_SIGNATURE') body.webhook.signature = signatureSettings(m);
    if (m.maxPerMinute.trim()) body.webhook.maxPerMinute = Number(m.maxPerMinute);
  }
  if (readsOnInterval(kind) && m.pollIntervalSeconds.trim()) {
    body.pollIntervalSeconds = Number(m.pollIntervalSeconds.trim());
  }
  return body;
}
