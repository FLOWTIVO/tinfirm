import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DOCUMENT,
  effect,
  inject,
  Injector,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  form,
  FormField,
  maxLength,
  pattern,
  required,
  submit,
  validate,
} from '@angular/forms/signals';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCheck,
  lucideChevronLeft,
  lucideChevronRight,
  lucideCircleAlert,
} from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { createSystem, listNetworks, updateSystem } from '../../../api/generated/functions';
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
import { mapSubmissionError } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { firstError } from '../../../shared/forms';
import { SECURITY_LEVEL_HINTS, SECURITY_LEVEL_LABELS } from '../../../shared/security-levels';
import { credentialRequiredMessage, NoAccountField } from './no-account-field';
import { isPointer } from './webhook/webhook-mapping';
import { WebhookSecret, type WebhookScheme } from './webhook/webhook-secret';
import {
  BASE_URL_PATTERN,
  FEED_URL_PATTERN,
  HEADER_NAME_PATTERN,
  isChatKind,
  registrableKinds,
  pollDefault,
  pollIntervalError,
  readsOnInterval,
  systemKind,
} from './system-kinds';

type Transport = NonNullable<SlackSystemSettings['transport']>;

interface SystemModel {
  /** Empty until it is picked: the kind comes first (the web plan §5, Systems). */
  kind: SystemKind | '';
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

type SignatureEncoding = NonNullable<WebhookSignatureSettings['encoding']>;

const EMPTY: SystemModel = {
  kind: '',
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

/**
 * The steps of registering a system: its kind, its name and address, then the kind's own settings.
 * A change is one form.
 */
export type SystemStep = 'kind' | 'details' | 'settings';

const STEP_LABELS: Record<SystemStep, string> = {
  kind: 'Kind',
  details: 'Details',
  settings: 'Settings',
};

/** The fields a step can ask for: every field of the model but the choices made with radios. */
type SystemField = Exclude<
  keyof SystemModel,
  | 'kind'
  | 'transport'
  | 'scheme'
  | 'signatureEncoding'
  | 'accountsRequired'
  | 'network'
  | 'securityLevel'
>;

/** Each field's input, which takes the focus when its step opens or its error is shown. */
const FIELD_IDS: Record<SystemField, string> = {
  name: 'system-name',
  baseUrl: 'system-base-url',
  authHeader: 'system-auth-header',
  tenantId: 'system-tenant-id',
  appId: 'system-app-id',
  secretHeader: 'webhook-header',
  signatureHeader: 'webhook-signature-header',
  signaturePrefix: 'webhook-signature-prefix',
  deliveryIdHeader: 'webhook-delivery-id-header',
  signatureTimestamp: 'webhook-signature-timestamp',
  maxPerMinute: 'webhook-rate',
  pollIntervalSeconds: 'system-poll-interval',
};

/** A kind with settings of its own is registered in three steps; GIT, which has none, in two. */
export function hasSettings(kind: SystemKind): boolean {
  return (
    readsOnInterval(kind) || systemKind(kind).authHeader || isChatKind(kind) || kind === 'WEBHOOK'
  );
}

/** The fields a step asks for, in their order: Next checks these and no others. */
export function stepFields(
  step: SystemStep,
  m: Pick<SystemModel, 'kind' | 'scheme' | 'accountsRequired'>,
): SystemField[] {
  const kind = m.kind;
  if (!kind || step === 'kind') return [];
  const info = systemKind(kind);
  const fields: SystemField[] = [];
  if (step === 'details') {
    fields.push('name');
    if (info.baseUrl) fields.push('baseUrl');
    return fields;
  }
  if (kind === 'TEAMS') fields.push('tenantId', 'appId');
  if (kind === 'WEBHOOK') {
    if (m.scheme === 'SECRET_HEADER') fields.push('secretHeader');
    if (m.scheme === 'BODY_SIGNATURE') {
      fields.push('signatureHeader', 'signaturePrefix', 'deliveryIdHeader', 'signatureTimestamp');
    }
    fields.push('maxPerMinute');
  }
  if (readsOnInterval(kind)) fields.push('pollIntervalSeconds');
  if (info.authHeader && m.accountsRequired) fields.push('authHeader');
  return fields;
}

/** What the settings step asks, under the title. */
function settingsDescription(kind: SystemKind): string {
  switch (kind) {
    case 'SLACK':
      return 'How Slack’s events reach Tinfirm.';
    case 'TEAMS':
      return 'The tenant and the bot it is registered with. Both are fixed once registered.';
    case 'WEBHOOK':
      return 'How the sender proves a delivery is theirs, and how many it may send.';
    case 'FEED':
      return 'How often Tinfirm reads the feed. Optional.';
    case 'MCP':
      return 'Whether it needs accounts, and how their token reaches it. Optional.';
    default:
      return 'How often Tinfirm checks it for changes. Optional: empty keeps the default.';
  }
}

/** The step indicator's pills, as the run page's phase chips (DESIGN.md): current, passed, to come. */
const STEP_PILL = {
  current: 'border-primary bg-primary text-primary-foreground pe-2.5',
  done: 'bg-muted text-primary pe-1 sm:pe-2.5',
  todo: 'border-input text-muted-foreground border-dashed pe-1 sm:pe-2.5',
} as const;

const STEP_DOT = {
  current: 'bg-primary-foreground/20',
  done: 'bg-primary/10',
  todo: 'border-input border',
} as const;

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

/**
 * Where senders people use put their signature, as their documentation says (read on 2026-12-30): a button of each fills
 * the fields in.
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
const SIGNATURE_ENCODINGS: readonly { value: SignatureEncoding; label: string }[] = [
  { value: 'HEX', label: 'Hexadecimal' },
  { value: 'BASE64', label: 'Base64' },
];

/** What may stand before a signature: commas and spaces stand between several. */
const SIGNATURE_PREFIX_PATTERN = /^[!-+.-~-]{1,32}$/;

/** The fields of a sender's signature, from the settings the system has; empty for none. */
function signatureFields(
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
const GUID_PATTERN =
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

/** Messages for the problems of a create or a change, in the words of this dialog. */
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

/**
 * Register a system, or change one (the web plan §5, Systems). A new system is registered in steps:
 * its kind (trackers, code hosts, MCP servers, chats, webhooks), then its name and the base URL
 * where the kind takes one, then the kind's own settings, a step GIT skips. Nobody types a handle,
 * the prefix of its tools in a run: the server makes it from the name and never changes it (the
 * rule of CONVENTIONS §15.2), so a rename keeps every tool's name. Next checks only the
 * step's fields; a refusal from the server opens the step of its field. A change is one form that
 * keeps the kind and the base URL, which never change (a token is sent only where it was
 * connected), except an MCP server's endpoint (ADR-0079), whose change removes every account and
 * credential on it, as the form warns. The parent owns `open` and gets the saved system.
 */
@Component({
  selector: 'app-system-dialog',
  imports: [
    FormField,
    NgIcon,
    NoAccountField,
    HlmAlertImports,
    HlmButton,
    HlmDialogImports,
    HlmFieldImports,
    HlmInput,
    HlmNativeSelectImports,
    HlmSpinner,
    WebhookSecret,
  ],
  providers: [
    provideIcons({ lucideCheck, lucideChevronLeft, lucideChevronRight, lucideCircleAlert }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hlm-dialog [state]="open() ? 'open' : 'closed'" (closed)="open.set(false)">
      <hlm-dialog-content
        *hlmDialogPortal="let ctx"
        class="max-h-[92svh] grid-rows-[auto_minmax(0,1fr)_auto] overflow-y-auto sm:max-w-lg"
        data-testid="system-dialog"
      >
        <hlm-dialog-header>
          <h2 hlmDialogTitle>
            {{
              created()
                ? created()!.name + ' is registered'
                : system()
                  ? 'Change ' + system()!.name
                  : 'Register a system'
            }}
          </h2>
          <p hlmDialogDescription>
            @if (created()) {
              Registered. The sender needs the URL and the secret.
            } @else if (system(); as s) {
              @if (s.kind === 'FEED' || s.kind === 'MCP') {
                Its kind stays as it is.
              } @else {
                Its kind and address stay as they are: an account's token is sent only where it was
                connected.
              }
            } @else {
              {{ stepDescription() }}
            }
          </p>
          @if (!created() && !system()) {
            <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              <ol class="flex items-center gap-1.5" aria-label="Steps" data-testid="system-steps">
                @for (item of stepItems(); track item.key; let first = $first) {
                  <li
                    class="flex items-center gap-1.5"
                    [attr.aria-current]="item.state === 'current' ? 'step' : null"
                  >
                    @if (!first) {
                      <span class="bg-input h-px w-4" aria-hidden="true"></span>
                    }
                    <span
                      class="inline-flex h-6 items-center gap-1.5 rounded-full border ps-1 text-xs font-semibold"
                      [class]="item.pill"
                    >
                      <span
                        class="inline-flex size-4 items-center justify-center rounded-full font-mono text-[10px]"
                        [class]="item.dot"
                        aria-hidden="true"
                      >
                        @if (item.state === 'done') {
                          <ng-icon name="lucideCheck" size="10" />
                        } @else {
                          {{ item.number }}
                        }
                      </span>
                      <span [class]="item.labelClass">{{ item.label }}</span>
                      @if (item.state === 'done') {
                        <span class="sr-only">, done</span>
                      }
                    </span>
                  </li>
                }
              </ol>
              <span
                class="text-muted-foreground ms-auto text-xs font-semibold tabular-nums"
                aria-live="polite"
                data-testid="system-step-count"
                >{{ stepCount() }}</span
              >
            </div>
          }
        </hlm-dialog-header>

        @if (created(); as c) {
          <app-webhook-secret
            class="min-h-0 overflow-y-auto"
            [secret]="c.webhook?.secret ?? ''"
            [url]="c.webhook?.url ?? null"
            [proof]="c.webhook!"
            [created]="true"
          />
        } @else {
          <form
            id="system-form"
            class="-mx-6 flex min-h-0 flex-col gap-4 overflow-y-auto px-6 py-1"
            novalidate
            (submit)="onSubmit($event)"
          >
            @if (formError(); as message) {
              <div hlmAlert variant="destructive" data-testid="system-form-error">
                <ng-icon name="lucideCircleAlert" aria-hidden="true" />
                <p hlmAlertDescription>{{ message }}</p>
              </div>
            }

            @if (shows().kinds) {
              <fieldset class="flex flex-col gap-3" data-testid="kind-picker">
                <legend class="sr-only">Kind</legend>
                @for (group of groups; track group.group) {
                  <div class="flex flex-col gap-1.5">
                    <span class="text-muted-foreground text-xs font-semibold">{{
                      group.label
                    }}</span>
                    @for (choice of group.kinds; track choice.value) {
                      <label
                        class="has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-ring/50 hover:bg-accent flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm has-focus-visible:ring-3"
                      >
                        <input
                          type="radio"
                          name="system-kind"
                          class="accent-primary mt-0.5 size-4 shrink-0"
                          [id]="'system-kind-' + choice.value"
                          [value]="choice.value"
                          [checked]="model().kind === choice.value"
                          (change)="setKind(choice.value)"
                        />
                        <span class="flex min-w-0 flex-col gap-0.5">
                          <span class="font-semibold">{{ choice.label }}</span>
                          <span class="text-muted-foreground text-xs text-pretty">{{
                            choice.description
                          }}</span>
                        </span>
                      </label>
                    }
                  </div>
                }
              </fieldset>
              @if (model().kind && reached() > 0) {
                <p class="text-muted-foreground text-xs" data-testid="kind-change-hint">
                  Changing the kind clears its address and settings. The name stays.
                </p>
              }
            }

            @if (info(); as i) {
              @if (!system() && !shows().kinds) {
                <div
                  class="bg-muted flex items-center gap-2.5 rounded-lg py-1 ps-3 pe-1 text-sm"
                  data-testid="system-kind-chosen"
                >
                  <span class="text-muted-foreground text-xs font-semibold">Kind</span>
                  <span class="font-semibold">{{ i.label }}</span>
                  <button
                    hlmBtn
                    variant="ghost"
                    size="sm"
                    type="button"
                    class="text-primary ms-auto"
                    (click)="goTo('kind')"
                  >
                    Change<span class="sr-only"> the kind</span>
                  </button>
                </div>
              }

              @if (shows().details) {
                <div hlmField>
                  <label hlmFieldLabel for="system-name">Name</label>
                  <input
                    hlmInput
                    id="system-name"
                    autocomplete="off"
                    [placeholder]="i.label === 'MCP server' ? 'Notes' : i.label"
                    [formField]="systemForm.name"
                  />
                  @if (system(); as s) {
                    @if (i.tools) {
                      <p hlmFieldDescription data-testid="system-tools-prefix">
                        Its tools keep their names in a run,
                        <code class="font-mono">{{ s.handle }}_…</code>, whatever it is called.
                      </p>
                    }
                  }
                  <hlm-field-error>{{ firstError(systemForm.name) }}</hlm-field-error>
                </div>

                <div hlmField data-testid="system-security-level">
                  <label hlmFieldLabel for="system-security-level">Security level</label>
                  <hlm-native-select
                    selectId="system-security-level"
                    [value]="model().securityLevel"
                    (valueChange)="setSecurityLevel($event)"
                  >
                    @for (level of securityLevels; track level) {
                      <option [value]="level">{{ securityLevelLabels[level] }}</option>
                    }
                  </hlm-native-select>
                  <p hlmFieldDescription>
                    {{ securityLevelHints[model().securityLevel] }}
                    @if (model().securityLevel !== 'STANDARD') {
                      Conversations that use it keep its level, and so do their memory notes.
                    }
                  </p>
                </div>

                @if (
                  (!system() || i.value === 'MCP' || i.value === 'FEED') && i.baseUrl;
                  as baseUrl
                ) {
                  <div hlmField>
                    <label hlmFieldLabel for="system-base-url">{{ baseUrl.label }}</label>
                    <input
                      hlmInput
                      id="system-base-url"
                      class="font-mono"
                      type="url"
                      autocomplete="off"
                      spellcheck="false"
                      [placeholder]="baseUrl.placeholder"
                      [formField]="systemForm.baseUrl"
                    />
                    <p hlmFieldDescription>
                      {{ baseUrl.hint }}
                      @if (i.value === 'MCP') {
                        A new one later, or another network, removes the server’s accounts and
                        credentials.
                      } @else if (i.value === 'FEED') {
                        Another one later is another feed: its first read only notes what it lists.
                      } @else {
                        It never changes later.
                      }
                    </p>
                    @if (moves()) {
                      <p
                        class="text-sm text-warning"
                        role="status"
                        data-testid="system-endpoint-warning"
                      >
                        Saving removes every account and credential on this server, and its app: no
                        token is sent to the new address.
                        @if (model().accountsRequired) {
                          Add a credential for it afterwards and lend it again: Tinfirm then reads
                          its tools from there.
                        }
                        Its tools, agents and triggers stay.
                      </p>
                    }
                    @if (losesToken()) {
                      <p
                        class="text-sm text-warning"
                        role="status"
                        data-testid="system-feed-token-warning"
                      >
                        Saving removes the feed’s token: it is not sent to another host. Add one for
                        the new feed afterwards, if it needs it.
                      </p>
                    }
                    <hlm-field-error>{{ firstError(systemForm.baseUrl) }}</hlm-field-error>
                  </div>
                }

                @if (i.value === 'MCP' && networks().length) {
                  <div hlmField data-testid="system-network">
                    <label hlmFieldLabel for="system-network">Network</label>
                    <hlm-native-select
                      selectId="system-network"
                      [value]="model().network"
                      (valueChange)="setNetwork($event ?? '')"
                    >
                      @for (choice of networks(); track choice.value) {
                        <option hlmNativeSelectOption [value]="choice.value">
                          {{ choice.label }}
                        </option>
                      }
                    </hlm-native-select>
                    <p hlmFieldDescription data-testid="system-network-hint">
                      {{ networkHint() }}
                    </p>
                  </div>
                }
              }

              @if (shows().settings) {
                @if (i.value === 'SLACK') {
                  <fieldset class="flex flex-col gap-1.5" data-testid="slack-transport">
                    <legend class="mb-1 text-sm font-semibold">How events arrive</legend>
                    @for (choice of transports; track choice.value) {
                      <label
                        class="has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-ring/50 hover:bg-accent flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm has-focus-visible:ring-3"
                      >
                        <input
                          type="radio"
                          name="slack-transport"
                          class="accent-primary mt-0.5 size-4 shrink-0"
                          [id]="'slack-transport-' + choice.value"
                          [value]="choice.value"
                          [checked]="model().transport === choice.value"
                          (change)="setTransport(choice.value)"
                        />
                        <span class="flex min-w-0 flex-col gap-0.5">
                          <span class="font-semibold">{{ choice.label }}</span>
                          <span class="text-muted-foreground text-xs text-pretty">{{
                            choice.description
                          }}</span>
                        </span>
                      </label>
                    }
                  </fieldset>
                }

                @if (i.value === 'TEAMS' && !system()) {
                  <div hlmField>
                    <label hlmFieldLabel for="system-tenant-id">Tenant ID</label>
                    <input
                      hlmInput
                      id="system-tenant-id"
                      class="font-mono"
                      autocomplete="off"
                      spellcheck="false"
                      placeholder="00000000-0000-0000-0000-000000000000"
                      [formField]="systemForm.tenantId"
                    />
                    <p hlmFieldDescription>
                      Your Microsoft Entra tenant, where the single-tenant Azure Bot is registered.
                      It never changes later.
                    </p>
                    <hlm-field-error>{{ firstError(systemForm.tenantId) }}</hlm-field-error>
                  </div>
                  <div hlmField>
                    <label hlmFieldLabel for="system-app-id">Microsoft App ID</label>
                    <input
                      hlmInput
                      id="system-app-id"
                      class="font-mono"
                      autocomplete="off"
                      spellcheck="false"
                      placeholder="00000000-0000-0000-0000-000000000000"
                      [formField]="systemForm.appId"
                    />
                    <p hlmFieldDescription>
                      The Azure Bot's app, with the Teams channel on. Its password is set with the
                      bot, on the system's page.
                    </p>
                    <hlm-field-error>{{ firstError(systemForm.appId) }}</hlm-field-error>
                  </div>
                }

                @if (i.value === 'WEBHOOK') {
                  <fieldset class="flex flex-col gap-1.5" data-testid="webhook-scheme">
                    <legend class="mb-1 text-sm font-semibold">
                      How the sender proves it is them
                    </legend>
                    @for (choice of schemes; track choice.value) {
                      <label
                        class="has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-ring/50 hover:bg-accent flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm has-focus-visible:ring-3"
                      >
                        <input
                          type="radio"
                          name="webhook-scheme"
                          class="accent-primary mt-0.5 size-4 shrink-0"
                          [id]="'webhook-scheme-' + choice.value"
                          [value]="choice.value"
                          [checked]="model().scheme === choice.value"
                          (change)="setScheme(choice.value)"
                        />
                        <span class="flex min-w-0 flex-col gap-0.5">
                          <span class="font-semibold">{{ choice.label }}</span>
                          <span class="text-muted-foreground text-xs text-pretty">{{
                            choice.description
                          }}</span>
                        </span>
                      </label>
                    }
                  </fieldset>
                  @if (model().scheme === 'SECRET_HEADER') {
                    <div hlmField>
                      <label hlmFieldLabel class="items-baseline" for="webhook-header"
                        >Header
                        <span class="text-muted-foreground text-xs font-medium"
                          >Optional</span
                        ></label
                      >
                      <input
                        hlmInput
                        id="webhook-header"
                        class="font-mono"
                        autocomplete="off"
                        spellcheck="false"
                        placeholder="X-Tinfirm-Secret"
                        [formField]="systemForm.secretHeader"
                      />
                      <p hlmFieldDescription>Empty: X-Tinfirm-Secret.</p>
                      <hlm-field-error>{{ firstError(systemForm.secretHeader) }}</hlm-field-error>
                    </div>
                  }
                  @if (model().scheme === 'BODY_SIGNATURE') {
                    <div class="flex flex-wrap items-center gap-1.5" data-testid="webhook-senders">
                      <span class="text-muted-foreground me-1 text-xs font-semibold"
                        >Fill in for</span
                      >
                      @for (sender of senders; track sender.name) {
                        <button
                          hlmBtn
                          variant="outline"
                          size="sm"
                          type="button"
                          class="max-sm:h-11"
                          (click)="fillFor(sender.signature)"
                        >
                          {{ sender.name }}
                        </button>
                      }
                    </div>
                    <div hlmField>
                      <label hlmFieldLabel for="webhook-signature-header">Signature header</label>
                      <input
                        hlmInput
                        id="webhook-signature-header"
                        class="font-mono"
                        autocomplete="off"
                        spellcheck="false"
                        placeholder="Linear-Signature"
                        [formField]="systemForm.signatureHeader"
                      />
                      <hlm-field-error>{{
                        firstError(systemForm.signatureHeader)
                      }}</hlm-field-error>
                    </div>
                    <fieldset class="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm">
                      <legend class="mb-1.5 text-sm font-semibold">Written as</legend>
                      @for (encoding of encodings; track encoding.value) {
                        <label class="flex cursor-pointer items-center gap-2 max-sm:min-h-11">
                          <input
                            type="radio"
                            name="webhook-signature-encoding"
                            class="accent-primary size-4 shrink-0"
                            [value]="encoding.value"
                            [checked]="model().signatureEncoding === encoding.value"
                            (change)="setSignatureEncoding(encoding.value)"
                          />
                          {{ encoding.label }}
                        </label>
                      }
                    </fieldset>
                    <div class="grid gap-4 sm:grid-cols-2">
                      <div hlmField>
                        <label hlmFieldLabel class="items-baseline" for="webhook-signature-prefix"
                          >Text before it
                          <span class="text-muted-foreground text-xs font-medium"
                            >Optional</span
                          ></label
                        >
                        <input
                          hlmInput
                          id="webhook-signature-prefix"
                          class="font-mono"
                          autocomplete="off"
                          spellcheck="false"
                          placeholder="sha256="
                          [formField]="systemForm.signaturePrefix"
                        />
                        <hlm-field-error>{{
                          firstError(systemForm.signaturePrefix)
                        }}</hlm-field-error>
                      </div>
                      <div hlmField>
                        <label hlmFieldLabel class="items-baseline" for="webhook-delivery-id-header"
                          >Delivery id header
                          <span class="text-muted-foreground text-xs font-medium"
                            >Optional</span
                          ></label
                        >
                        <input
                          hlmInput
                          id="webhook-delivery-id-header"
                          class="font-mono"
                          autocomplete="off"
                          spellcheck="false"
                          placeholder="Linear-Delivery"
                          [formField]="systemForm.deliveryIdHeader"
                        />
                        <hlm-field-error>{{
                          firstError(systemForm.deliveryIdHeader)
                        }}</hlm-field-error>
                      </div>
                    </div>
                    <div hlmField>
                      <label hlmFieldLabel class="items-baseline" for="webhook-signature-timestamp"
                        >Time it was sent, in the body
                        <span class="text-muted-foreground text-xs font-medium"
                          >Optional</span
                        ></label
                      >
                      <input
                        hlmInput
                        id="webhook-signature-timestamp"
                        class="font-mono"
                        autocomplete="off"
                        spellcheck="false"
                        placeholder="/webhookTimestamp"
                        [formField]="systemForm.signatureTimestamp"
                      />
                      <p hlmFieldDescription>
                        A JSON Pointer. With it, a delivery sent more than 5 minutes from now is
                        refused. Leave it empty if the body has only the time of the event.
                      </p>
                      <hlm-field-error>{{
                        firstError(systemForm.signatureTimestamp)
                      }}</hlm-field-error>
                    </div>
                  }
                  <div hlmField>
                    <label hlmFieldLabel class="items-baseline" for="webhook-rate"
                      >Deliveries a minute
                      <span class="text-muted-foreground text-xs font-medium">Optional</span></label
                    >
                    <input
                      hlmInput
                      id="webhook-rate"
                      inputmode="numeric"
                      class="w-32"
                      [placeholder]="system() ? '' : 'default'"
                      [formField]="systemForm.maxPerMinute"
                    />
                    <p hlmFieldDescription>
                      More are refused (429), and the sender tries again. Empty: the company's
                      default, set in Settings.
                    </p>
                    <hlm-field-error>{{ firstError(systemForm.maxPerMinute) }}</hlm-field-error>
                  </div>
                }

                @if (polls()) {
                  <div hlmField>
                    <label hlmFieldLabel class="items-baseline" for="system-poll-interval"
                      >{{ feed() ? 'Read the feed every' : 'Check for changes every' }}
                      <span class="text-muted-foreground text-xs font-medium">Optional</span></label
                    >
                    <div class="flex items-center gap-2">
                      <input
                        hlmInput
                        id="system-poll-interval"
                        inputmode="numeric"
                        class="w-28 font-mono"
                        autocomplete="off"
                        [placeholder]="'' + pollDefault()"
                        [formField]="systemForm.pollIntervalSeconds"
                      />
                      <span class="text-muted-foreground text-sm">seconds</span>
                    </div>
                    <p hlmFieldDescription>
                      @if (feed()) {
                        How often Tinfirm reads the feed while a trigger on it is active: from 30
                        seconds to an hour. Empty: every 5 minutes. A feed that changes a few times
                        a day needs no more.
                      } @else {
                        How often Tinfirm asks this system what changed, for the triggers that watch
                        it: from 30 seconds to an hour. Empty: every minute. More often reacts
                        sooner and uses more of the system’s rate limit.
                      }
                    </p>
                    <hlm-field-error>{{
                      firstError(systemForm.pollIntervalSeconds)
                    }}</hlm-field-error>
                  </div>
                }

                @if (i.authHeader) {
                  <app-no-account-field
                    fieldId="system-no-account"
                    [personal]="!!system()?.personal"
                    [noAccount]="!model().accountsRequired"
                    (noAccountChange)="setNoAccount($event)"
                  />
                }

                @if (asksAuthHeader()) {
                  <div hlmField>
                    <label hlmFieldLabel class="items-baseline" for="system-auth-header"
                      >Token header
                      <span class="text-muted-foreground text-xs font-medium">Optional</span></label
                    >
                    <input
                      hlmInput
                      id="system-auth-header"
                      class="font-mono"
                      autocomplete="off"
                      spellcheck="false"
                      placeholder="Authorization"
                      [formField]="systemForm.authHeader"
                    />
                    <p hlmFieldDescription>
                      The header an account's token goes in. Empty: Authorization: Bearer.
                    </p>
                    <hlm-field-error>{{ firstError(systemForm.authHeader) }}</hlm-field-error>
                  </div>
                }
              }
            }
          </form>
        }

        <hlm-dialog-footer>
          @if (created()) {
            <button hlmBtn type="button" data-testid="webhook-secret-done" (click)="done()">
              I have copied the secret
            </button>
          } @else {
            @if (!system() && step() !== 'kind') {
              <button
                hlmBtn
                variant="ghost"
                type="button"
                class="sm:me-auto"
                data-testid="system-back"
                (click)="back()"
              >
                <ng-icon name="lucideChevronLeft" aria-hidden="true" />
                Back
              </button>
            }
            <button hlmBtn variant="outline" type="button" hlmDialogClose>Cancel</button>
            @if (submits()) {
              <button
                hlmBtn
                type="submit"
                form="system-form"
                data-testid="system-save"
                [disabled]="systemForm().submitting()"
              >
                @if (systemForm().submitting()) {
                  <hlm-spinner aria-hidden="true" />
                }
                {{ system() ? 'Save' : 'Register' }}
              </button>
            } @else {
              <button
                hlmBtn
                type="submit"
                form="system-form"
                data-testid="system-next"
                [disabled]="!model().kind"
              >
                Next
                <ng-icon name="lucideChevronRight" aria-hidden="true" />
              </button>
            }
          }
        </hlm-dialog-footer>
      </hlm-dialog-content>
    </hlm-dialog>
  `,
})
export class SystemDialog {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);

  readonly open = model(false);
  /** The system to change; null registers a new one. */
  readonly system = input<ExternalSystem | null>(null);
  readonly saved = output<ExternalSystem>();

  protected readonly groups = registrableKinds();
  protected readonly firstError = firstError;
  protected readonly model = signal<SystemModel>({ ...EMPTY });
  protected readonly formError = signal<string | null>(null);
  protected readonly transports = TRANSPORTS;
  protected readonly schemes = SCHEMES;
  protected readonly senders = SENDERS;
  protected readonly encodings = SIGNATURE_ENCODINGS;
  /** A webhook just registered: its secret, shown once before the dialog closes. */
  protected readonly created = signal<ExternalSystem | null>(null);
  /** A tracker or code host whose issues triggers watch: its poll interval is asked for. */
  /** A tracker or code host whose issues triggers watch, or a feed: how often it is read is asked. */
  protected readonly polls = computed(() => readsOnInterval(this.model().kind));
  /** A feed Tinfirm reads (ADR-0129). */
  protected readonly feed = computed(() => this.model().kind === 'FEED');
  protected readonly pollDefault = computed(() => pollDefault(this.model().kind));
  protected readonly info = computed(() => {
    const kind = this.model().kind;
    return kind ? systemKind(kind) : null;
  });
  /** The networks the deployment declares for the company (ADR-0122), read when the dialog opens. */
  private readonly declared = signal<Network[]>([]);
  /**
   * What the network select offers; empty, and the select hidden, without a network to choose, and
   * for a personal server, which never goes through one.
   */
  protected readonly networks = computed(() => {
    const system = this.system();
    return system?.personal ? [] : networkChoices(this.declared(), system?.network ?? null);
  });
  protected readonly networkHint = computed(() => {
    const key = this.model().network;
    if (!key) return 'Tinfirm reaches the address itself, from where it runs.';
    const network = this.declared().find((n) => n.key === key);
    if (!network) {
      return 'The deployment no longer declares this network: nothing is sent to the server until another is chosen, or none.';
    }
    return network.allowHttp
      ? `Through ${network.name}: its gateway reaches the address on that network and finds its host there.`
      : `Through ${network.name}: its gateway reaches the address on that network and finds its host there. An https address only.`;
  });

  /**
   * The header a token goes in is asked for where one may be sent: not at the registration of an MCP
   * server that needs no account. A change keeps it, since such a server may still hold credentials.
   */
  protected readonly asksAuthHeader = computed(
    () => !!this.info()?.authHeader && (!!this.system() || this.model().accountsRequired),
  );

  /** The step of a registration on screen; a change has none. */
  protected readonly step = signal<SystemStep>('kind');
  /** The furthest step reached since the kind was picked, by index: the steps up to it are done. */
  protected readonly reached = signal(0);
  /** The server sent the person back to a step before the last: Register is offered there. */
  private readonly bounced = signal(false);
  protected readonly steps = computed<SystemStep[]>(() => {
    const kind = this.model().kind;
    return kind && !hasSettings(kind) ? ['kind', 'details'] : ['kind', 'details', 'settings'];
  });
  private readonly stepIndex = computed(() => this.steps().indexOf(this.step()));
  protected readonly stepItems = computed(() => {
    const current = this.stepIndex();
    const reached = this.reached();
    return this.steps().map((key, index) => {
      const state = index === current ? 'current' : index <= reached ? 'done' : 'todo';
      return {
        key,
        label: STEP_LABELS[key],
        number: index + 1,
        state,
        pill: STEP_PILL[state],
        dot: STEP_DOT[state],
        // On a phone only the current step keeps its name on screen; readers hear them all.
        labelClass: state === 'current' ? '' : 'max-sm:sr-only',
      };
    });
  });
  protected readonly stepCount = computed(
    () => `Step ${this.stepIndex() + 1} of ${this.steps().length}`,
  );
  protected readonly stepDescription = computed(() => {
    const kind = this.model().kind;
    switch (this.step()) {
      case 'kind':
        return 'A service agents work with, or a chat where people talk to them. Pick its kind first; each kind asks only for what it needs.';
      case 'details':
        return kind && systemKind(kind).baseUrl
          ? 'What it is called, and where Tinfirm reaches it.'
          : 'What it is called in Tinfirm.';
      default:
        return kind ? settingsDescription(kind) : '';
    }
  });
  /** What the form shows: a change all its fields at once, a registration its step's. */
  protected readonly shows = computed(() => {
    const editing = !!this.system();
    const step = this.step();
    return {
      kinds: !editing && step === 'kind',
      details: editing || step === 'details',
      settings: editing || step === 'settings',
    };
  });
  /** A change that gives the MCP server a new endpoint: the form warns what goes with the old one. */
  protected readonly moves = computed(() => {
    const system = this.system();
    return !!system && movesEndpoint(this.model(), system);
  });
  protected readonly losesToken = computed(() => {
    const system = this.system();
    return !!system && losesFeedToken(this.model(), system);
  });
  /** The form submits: a change, the last step, or the step the server sent the person back to. */
  protected readonly submits = computed(
    () => !!this.system() || this.bounced() || this.stepIndex() === this.steps().length - 1,
  );

  protected readonly systemForm = form(this.model, (path) => {
    required(path.name, { message: 'Enter a name.' });
    maxLength(path.name, 100, { message: 'At most 100 characters.' });
    // A registration's address, and a change's of an MCP server or a feed: the only ones that change.
    required(path.baseUrl, {
      message: 'Enter the address.',
      when: ({ valueOf }) => this.asksBaseUrl() && !!kindTakesBaseUrl(valueOf(path.kind)),
    });
    maxLength(path.baseUrl, 500, { message: 'At most 500 characters.' });
    pattern(path.baseUrl, BASE_URL_PATTERN, {
      message: 'Enter an https address, such as https://jira.example.com.',
      when: ({ value, valueOf }) =>
        this.asksBaseUrl() && valueOf(path.kind) !== 'FEED' && value().trim() !== '',
    });
    // A feed's URL keeps its query (ADR-0129): https://example.com/feed?lang=en.
    pattern(path.baseUrl, FEED_URL_PATTERN, {
      message: 'An https URL, such as https://example.com/feed.xml.',
      when: ({ value, valueOf }) =>
        this.asksBaseUrl() && valueOf(path.kind) === 'FEED' && value().trim() !== '',
    });
    required(path.tenantId, {
      message: 'Enter the tenant ID.',
      when: ({ valueOf }) => !this.system() && valueOf(path.kind) === 'TEAMS',
    });
    pattern(path.tenantId, GUID_PATTERN, {
      message: 'A GUID, such as 72f988bf-86f1-41af-91ab-2d7cd011db47.',
      when: ({ value }) => !this.system() && value().trim() !== '',
    });
    required(path.appId, {
      message: 'Enter the Microsoft App ID.',
      when: ({ valueOf }) => !this.system() && valueOf(path.kind) === 'TEAMS',
    });
    pattern(path.appId, GUID_PATTERN, {
      message: 'A GUID, as the Azure Bot’s configuration shows it.',
      when: ({ value }) => !this.system() && value().trim() !== '',
    });
    // Only the header scheme sends a header: a header typed before the scheme changed blocks nothing.
    pattern(path.secretHeader, HEADER_NAME_PATTERN, {
      message: 'A header name: letters, digits and dashes, no colon or spaces.',
      when: ({ value, valueOf }) =>
        valueOf(path.scheme) === 'SECRET_HEADER' && value().trim() !== '',
    });
    // The sender's own signature (ADR-0136): only its scheme sends these.
    required(path.signatureHeader, {
      message: 'Enter the header the sender puts its signature in.',
      when: ({ valueOf }) => valueOf(path.scheme) === 'BODY_SIGNATURE',
    });
    for (const header of [path.signatureHeader, path.deliveryIdHeader]) {
      pattern(header, HEADER_NAME_PATTERN, {
        message: 'A header name: letters, digits and dashes, no colon or spaces.',
        when: ({ value, valueOf }) =>
          valueOf(path.scheme) === 'BODY_SIGNATURE' && value().trim() !== '',
      });
    }
    pattern(path.signaturePrefix, SIGNATURE_PREFIX_PATTERN, {
      message: 'At most 32 characters, without a space or a comma.',
      when: ({ value, valueOf }) =>
        valueOf(path.scheme) === 'BODY_SIGNATURE' && value().trim() !== '',
    });
    validate(path.signatureTimestamp, ({ value, valueOf }) => {
      const pointer = value().trim();
      if (valueOf(path.scheme) !== 'BODY_SIGNATURE' || !pointer || isPointer(pointer)) {
        return undefined;
      }
      return { kind: 'pointer', message: 'A JSON Pointer such as /webhookTimestamp.' };
    });
    validate(path.maxPerMinute, ({ value }) => {
      const text = value().trim();
      if (!text) return undefined;
      const n = Number(text);
      return Number.isInteger(n) && n >= 1 && n <= 6000
        ? undefined
        : { kind: 'range', message: 'A whole number from 1 to 6000.' };
    });
    validate(path.pollIntervalSeconds, ({ value, valueOf }) => {
      if (!readsOnInterval(valueOf(path.kind))) return undefined;
      const message = pollIntervalError(value());
      return message ? { kind: 'range', message } : undefined;
    });
    pattern(path.authHeader, HEADER_NAME_PATTERN, {
      message: 'A header name: letters, digits and dashes, no colon or spaces.',
      when: ({ value }) => this.asksAuthHeader() && value().trim() !== '',
    });
  });

  /** The form asks for the base URL: a registration's, or an MCP server's or a feed's on a change. */
  private asksBaseUrl(): boolean {
    const system = this.system();
    return !system || system.kind === 'MCP' || system.kind === 'FEED';
  }

  constructor() {
    // Every opening starts from the system to change, or from nothing at the first step.
    effect(() => {
      if (!this.open()) return;
      const system = this.system();
      untracked(() => {
        this.model.set(
          system
            ? {
                kind: system.kind,
                name: system.name,
                baseUrl: system.baseUrl ?? '',
                authHeader: system.authHeader ?? '',
                transport: system.chat?.transport ?? 'EVENTS_API',
                tenantId: system.chat?.tenantId ?? '',
                appId: system.chat?.appId ?? '',
                scheme: system.webhook?.scheme ?? 'STANDARD',
                secretHeader: system.webhook?.secretHeader ?? '',
                ...signatureFields(system.webhook?.signature),
                maxPerMinute:
                  system.webhook?.maxPerMinute != null ? String(system.webhook.maxPerMinute) : '',
                pollIntervalSeconds:
                  system.pollIntervalSeconds != null ? String(system.pollIntervalSeconds) : '',
                accountsRequired: system.accountsRequired,
                network: system.network?.key ?? '',
                securityLevel: system.securityLevel,
              }
            : { ...EMPTY },
        );
        this.systemForm().reset();
        this.formError.set(null);
        this.created.set(null);
        this.step.set('kind');
        this.reached.set(0);
        this.bounced.set(false);
        this.networksRead = false;
        this.opening++;
        this.declared.set([]);
      });
    });
    // The networks are read once a company MCP server is picked or changed: no other kind, and no
    // personal server, goes through one.
    effect(() => {
      if (!this.open() || this.model().kind !== 'MCP' || this.system()?.personal) return;
      untracked(() => {
        if (this.networksRead) return;
        this.networksRead = true;
        void this.loadNetworks();
      });
    });
  }

  /** Whether this opening read the networks already. */
  private networksRead = false;

  /** Counts the openings, so that an answer read for an earlier one is dropped. */
  private opening = 0;

  /**
   * The networks the company's MCP servers may be reached through. None when the deployment
   * declares none, or when they cannot be read: the select is then not shown, and nothing changes.
   * An answer that comes after the dialog was opened again, or for another company, is dropped:
   * it would offer networks that a registration or a change of this one cannot name.
   */
  private async loadNetworks(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId) return;
    const opening = this.opening;
    let networks: Network[];
    try {
      networks = (await this.api.invoke(listNetworks, { companyId })).items;
    } catch {
      networks = [];
    }
    if (opening !== this.opening || companyId !== this.current.id()) return;
    this.declared.set(networks);
  }

  protected setNetwork(network: string): void {
    this.model.update((m) => ({ ...m, network }));
  }

  /** Another kind: its address and settings start over; the name stays. */
  protected setKind(kind: SystemKind): void {
    const m = this.model();
    if (m.kind === kind) return;
    this.model.set({ ...EMPTY, kind, name: m.name });
    this.systemForm().reset();
    this.reached.set(0);
    this.bounced.set(false);
  }

  protected readonly securityLevels: readonly SecurityLevel[] = [
    'STANDARD',
    'CONFIDENTIAL',
    'RESTRICTED',
  ];
  protected readonly securityLevelLabels = SECURITY_LEVEL_LABELS;
  protected readonly securityLevelHints = SECURITY_LEVEL_HINTS;

  protected setSecurityLevel(value: string | null | undefined): void {
    const level = this.securityLevels.find((candidate) => candidate === value) ?? 'STANDARD';
    this.model.update((m) => ({ ...m, securityLevel: level }));
  }

  protected setNoAccount(noAccount: boolean): void {
    this.model.update((m) => ({ ...m, accountsRequired: !noAccount }));
  }

  protected setTransport(transport: Transport): void {
    this.model.update((m) => ({ ...m, transport }));
  }

  protected setScheme(scheme: WebhookScheme): void {
    this.model.update((m) => ({ ...m, scheme }));
  }

  /** A sender people use: its signature's fields, filled in as its documentation says. */
  protected fillFor(signature: WebhookSignatureSettings): void {
    this.model.update((m) => ({ ...m, ...signatureFields(signature) }));
  }

  protected setSignatureEncoding(signatureEncoding: SignatureEncoding): void {
    this.model.update((m) => ({ ...m, signatureEncoding }));
  }

  /** Next: the step's own fields are checked, and only valid ones move on. */
  protected next(): void {
    if (!this.model().kind) return;
    const fields = stepFields(this.step(), this.model());
    for (const name of fields) this.systemForm[name]().markAsTouched();
    const invalid = fields.find((name) => this.systemForm[name]().invalid());
    if (invalid) {
      this.focus(FIELD_IDS[invalid]);
      return;
    }
    const following = this.steps()[this.stepIndex() + 1];
    if (following) this.goTo(following);
  }

  /** Back keeps everything typed. */
  protected back(): void {
    const previous = this.steps()[this.stepIndex() - 1];
    if (previous) this.goTo(previous);
  }

  protected goTo(step: SystemStep): void {
    this.step.set(step);
    this.reached.update((reached) => Math.max(reached, this.steps().indexOf(step)));
    this.bounced.set(false);
    this.formError.set(null);
    this.focus(this.firstFieldId(step));
  }

  /** The secret was copied: the dialog closes and hands the system over, without its secret. */
  protected done(): void {
    const system = this.created();
    if (!system) return;
    this.created.set(null);
    this.open.set(false);
    this.saved.emit(
      system.webhook ? { ...system, webhook: { ...system.webhook, secret: null } } : system,
    );
  }

  /** Enter goes to Next; only the last step, or the one the server sent the person back to, submits. */
  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.submits()) void this.save();
    else this.next();
  }

  private async save(): Promise<void> {
    const companyId = this.current.id();
    const kind = this.model().kind;
    if (!companyId || !kind) return;
    this.formError.set(null);
    const saved = await submit(this.systemForm, async () => {
      try {
        const existing = this.system();
        const saved = existing
          ? await this.api.invoke(updateSystem, {
              companyId,
              systemId: existing.id,
              body: systemChanges(this.model(), existing),
            })
          : await this.api.invoke(createSystem, {
              companyId,
              body: createBody(this.model(), kind),
            });
        if (!existing && saved.webhook?.secret) {
          // Shown once: the dialog stays open on it until the person has copied it.
          this.created.set(saved);
          return undefined;
        }
        this.open.set(false);
        this.saved.emit(saved);
        return undefined;
      } catch (error) {
        const failure = mapSubmissionError(this.systemForm, error, {
          codeFields: {
            DUPLICATE_SYSTEM_NAME: 'name',
            INVALID_BASE_URL: 'baseUrl',
            CHAT_WORKSPACE_TAKEN: 'tenantId',
            // A network the deployment no longer declares, or another company's: the address's step.
            NETWORK_INVALID: 'baseUrl',
            WEBHOOK_LIMIT_TOO_HIGH: 'maxPerMinute',
          },
          overrides: {
            ...SYSTEM_FORM_MESSAGES,
            CREDENTIAL_REQUIRED: credentialRequiredMessage(error),
          },
        });
        this.formError.set(failure.message);
        return failure.fieldErrors;
      }
    });
    if (!saved && !this.system() && this.open() && !this.created()) this.showFailedStep();
  }

  /**
   * After a refused submit, the first step with a field in error opens and that field takes the
   * focus. Before the last step, Register is offered there, so a fixed name needs no second walk.
   */
  private showFailedStep(): void {
    const steps = this.steps();
    for (const step of steps) {
      const failed = stepFields(step, this.model()).find((name) =>
        this.systemForm[name]().invalid(),
      );
      if (!failed) continue;
      this.step.set(step);
      this.bounced.set(step !== steps[steps.length - 1]);
      this.focus(FIELD_IDS[failed]);
      return;
    }
  }

  /** The control a step's focus lands on: the picked kind, a radio of the settings, else the first field. */
  private firstFieldId(step: SystemStep): string {
    const m = this.model();
    if (step === 'kind') return `system-kind-${m.kind || this.groups[0].kinds[0].value}`;
    if (step === 'settings' && m.kind === 'SLACK') return `slack-transport-${m.transport}`;
    if (step === 'settings' && m.kind === 'WEBHOOK') return `webhook-scheme-${m.scheme}`;
    if (step === 'settings' && m.kind === 'MCP') return 'system-no-account';
    const first = stepFields(step, m)[0];
    return first ? FIELD_IDS[first] : '';
  }

  private focus(id: string): void {
    afterNextRender(() => this.document.getElementById(id)?.focus(), {
      injector: this.injector,
    });
  }
}

function kindTakesBaseUrl(kind: SystemKind | ''): boolean {
  return kind !== '' && systemKind(kind).baseUrl !== null;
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
