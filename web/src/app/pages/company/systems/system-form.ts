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
  linkedSignal,
  output,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import {
  form,
  FormField,
  maxLength,
  pattern,
  required,
  submit,
  validate,
} from '@angular/forms/signals';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { Api } from '../../../api/generated/api';
import { createSystem, listNetworks, updateSystem } from '../../../api/generated/functions';
import type { ExternalSystem, SecurityLevel, SystemKind } from '../../../api/generated/models';
import { mapSubmissionError } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { ErrorAlert } from '../../../shared/error-alert';
import { shownError } from '../../../shared/forms';
import { FIELDS } from '../../../shared/place/fields';
import { Fold } from '../../../shared/place/fold';
import { SECURITY_LEVEL_HINTS, SECURITY_LEVEL_LABELS } from '../../../shared/security-levels';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import { capitalised, joinWords } from '../../../shared/words';
import { credentialRequiredMessage, NoAccountField } from './no-account-field';
import {
  createBody,
  GUID_PATTERN,
  losesFeedToken,
  modelOf,
  movesEndpoint,
  networkChoices,
  newModel,
  SCHEMES,
  SENDERS,
  signatureFields,
  SIGNATURE_ENCODINGS,
  SIGNATURE_PREFIX_PATTERN,
  type SignatureEncoding,
  SYSTEM_FORM_MESSAGES,
  systemChanges,
  type SystemModel,
  type Transport,
  TRANSPORTS,
} from './system-draft';
import {
  BASE_URL_PATTERN,
  FEED_URL_PATTERN,
  HEADER_NAME_PATTERN,
  POLL_INTERVALS,
  pollDefault,
  pollIntervalPhrase,
  readsOnInterval,
  systemKind,
} from './system-kinds';
import { isPointer } from './webhook/webhook-mapping';
import type { WebhookScheme } from './webhook/webhook-secret';

/** The fields that are typed, with the input that takes the focus when one is wrong, in order. */
const FIELD_IDS = {
  baseUrl: 'system-base-url',
  name: 'system-name',
  tenantId: 'system-tenant-id',
  appId: 'system-app-id',
  secretHeader: 'webhook-header',
  signatureHeader: 'webhook-signature-header',
  signaturePrefix: 'webhook-signature-prefix',
  deliveryIdHeader: 'webhook-delivery-id-header',
  signatureTimestamp: 'webhook-signature-timestamp',
  maxPerMinute: 'webhook-rate',
  pollIntervalSeconds: 'system-poll-interval',
  authHeader: 'system-auth-header',
} as const;
type TypedField = keyof typeof FIELD_IDS;

/** Those that stand in the fold of a new system. */
const FOLDED: ReadonlySet<TypedField> = new Set<TypedField>([
  'secretHeader',
  'signatureHeader',
  'signaturePrefix',
  'deliveryIdHeader',
  'signatureTimestamp',
  'maxPerMinute',
  'authHeader',
]);

/** A product that runs in its maker's cloud or on a server of the company's own. */
const VARIANTS: readonly {
  readonly cloud: SystemKind;
  readonly own: SystemKind;
  readonly name: string;
}[] = [
  { cloud: 'JIRA_CLOUD', own: 'JIRA_DC', name: 'Jira Cloud' },
  { cloud: 'BITBUCKET_CLOUD', own: 'BITBUCKET_DC', name: 'Bitbucket Cloud' },
];

const LEVELS: readonly SecurityLevel[] = ['STANDARD', 'CONFIDENTIAL', 'RESTRICTED'];

/**
 * The form of a system (the web plan §5, Systems; ADR-0146): a new one of a `kind`, its address and
 * name first and what is rare in a fold; or a change, one form with all its fields. Nobody types a
 * handle, the prefix of its tools in a run: the server makes it from the name and never changes it
 * (CONVENTIONS §15.2), so a rename keeps every tool's name. A kind never changes, nor an address (a
 * token is sent only where it was connected), except an MCP server's endpoint (ADR-0079), whose
 * change removes every account on it, and a feed's URL, as the form warns.
 *
 * The host has the button (`form="system-form"`), shows `busy`, and takes the system (`saved`); a new
 * webhook's answer still has its secret, which the server says once.
 */
@Component({
  selector: 'app-system-form',
  imports: [
    FormField,
    NgTemplateOutlet,
    HlmInput,
    HlmNativeSelectImports,
    ErrorAlert,
    Fold,
    NoAccountField,
    Segmented,
    ...FIELDS,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @let i = info();
    @let m = model();
    @let s = system();
    <form id="system-form" class="flex flex-col gap-4.5" novalidate (submit)="onSubmit($event)">
      <app-error-alert testId="system-form-error" [message]="formError()" />

      @if (!s && variants(); as runs) {
        <app-field name="Where it runs" labelId="system-runs-label">
          <app-segmented
            inputId="system-runs"
            labelledBy="system-runs-label"
            [options]="runs"
            [value]="chosen() ?? ''"
            (valueChange)="pickKind($any($event))"
          />
        </app-field>
      }

      @if (!s && m.kind === 'WEBHOOK') {
        <app-field
          name="Who sends it"
          for="webhook-sender"
          [hint]="senderNames + ' are filled in for you.'"
        >
          <hlm-native-select
            selectId="webhook-sender"
            [value]="sender()"
            (valueChange)="setSender($event ?? '')"
          >
            <option value="">Another sender</option>
            @for (known of senders; track known.name) {
              <option [value]="known.name">{{ known.name }}</option>
            }
          </hlm-native-select>
        </app-field>
      }

      @if (i.baseUrl; as baseUrl) {
        <app-field
          for="system-base-url"
          [name]="baseUrl.label"
          [hint]="addressHint()"
          [error]="shownError(systemForm.baseUrl)"
        >
          @if (addressChanges()) {
            <input
              hlmInput
              id="system-base-url"
              type="url"
              autocomplete="off"
              spellcheck="false"
              [placeholder]="baseUrl.placeholder"
              [formField]="systemForm.baseUrl"
            />
          } @else {
            <input hlmInput id="system-base-url" disabled [value]="m.baseUrl" />
          }
          @if (moves()) {
            <p class="text-warning text-sm" role="status" data-testid="system-endpoint-warning">
              Saving removes every account on this server, and its app: no token is sent to the new
              address.
              @if (m.accountsRequired) {
                Add an account for it afterwards and lend it again: Tinfirm then reads its tools
                from there.
              }
              Its tools, agents and triggers stay.
            </p>
          }
          @if (losesToken()) {
            <p class="text-warning text-sm" role="status" data-testid="system-feed-token-warning">
              Saving removes the feed’s token: it is not sent to another host. Add one for the new
              feed afterwards, if it needs it.
            </p>
          }
        </app-field>
      }

      <app-field
        name="Name"
        for="system-name"
        [hint]="nameHint()"
        [error]="shownError(systemForm.name)"
      >
        <input
          hlmInput
          id="system-name"
          autocomplete="off"
          [placeholder]="namePlaceholder()"
          [formField]="systemForm.name"
        />
      </app-field>

      @if (m.kind === 'SLACK') {
        <app-field name="How events arrive" labelId="slack-transport-label">
          <div
            class="flex flex-col gap-2.5"
            role="radiogroup"
            aria-labelledby="slack-transport-label"
            data-testid="slack-transport"
          >
            @for (choice of transports; track choice.value) {
              <app-option
                framed
                group="slack-transport"
                [inputId]="'slack-transport-' + choice.value"
                [heading]="choice.label"
                [note]="choice.description"
                [value]="choice.value"
                [checked]="m.transport === choice.value"
                (picked)="setTransport(choice.value)"
              />
            }
          </div>
        </app-field>
      }

      @if (m.kind === 'TEAMS' && !s) {
        <app-field
          name="Tenant ID"
          for="system-tenant-id"
          hint="Your Microsoft Entra tenant, where the single-tenant Azure Bot is registered. It never changes later."
          [error]="shownError(systemForm.tenantId)"
        >
          <input
            hlmInput
            id="system-tenant-id"
            class="font-mono"
            autocomplete="off"
            spellcheck="false"
            placeholder="00000000-0000-0000-0000-000000000000"
            [formField]="systemForm.tenantId"
          />
        </app-field>
        <app-field
          name="Microsoft App ID"
          for="system-app-id"
          hint="The Azure Bot’s app, with the Teams channel on. Its password comes with the bot, next."
          [error]="shownError(systemForm.appId)"
        >
          <input
            hlmInput
            id="system-app-id"
            class="font-mono"
            autocomplete="off"
            spellcheck="false"
            placeholder="00000000-0000-0000-0000-000000000000"
            [formField]="systemForm.appId"
          />
        </app-field>
      }

      @if (m.kind === 'WEBHOOK') {
        <app-field
          name="How it proves it is them"
          for="webhook-scheme"
          hintId="webhook-scheme-hint"
          [hint]="schemeHint()"
        >
          <hlm-native-select
            selectId="webhook-scheme"
            [value]="m.scheme"
            (valueChange)="setScheme($any($event))"
          >
            @for (choice of schemes; track choice.value) {
              <option [value]="choice.value">{{ choice.label }}</option>
            }
          </hlm-native-select>
        </app-field>
      }

      @if (i.authHeader) {
        <app-no-account-field
          fieldId="system-no-account"
          [personal]="!!s?.personal"
          [noAccount]="!m.accountsRequired"
          (noAccountChange)="setNoAccount($event)"
        />
      }

      @if (m.kind === 'FEED') {
        <app-field
          name="Read it every"
          for="system-poll-interval"
          hint="While a trigger on it is active. A feed that changes a few times a day needs no more than every 5 minutes."
          [error]="shownError(systemForm.pollIntervalSeconds)"
        >
          <hlm-native-select
            selectId="system-poll-interval"
            [value]="interval()"
            (valueChange)="setInterval($event)"
          >
            @for (choice of intervals(); track choice.value) {
              <option [value]="choice.value">{{ choice.label }}</option>
            }
          </hlm-native-select>
        </app-field>
      }

      @if (s) {
        <ng-container [ngTemplateOutlet]="rare" />
      } @else {
        <app-fold
          class="-mx-4 border-t"
          name="More settings"
          data-testid="more-settings"
          [value]="moreLine()"
          [(open)]="more"
        >
          <div class="flex flex-col gap-4.5 pt-1.5">
            <ng-container [ngTemplateOutlet]="rare" />
          </div>
        </app-fold>
      }
    </form>

    <ng-template #rare>
      @if (m.kind === 'WEBHOOK') {
        @if (m.scheme === 'SECRET_HEADER') {
          <app-field
            name="Header"
            for="webhook-header"
            hint="Empty: X-Tinfirm-Secret."
            [error]="shownError(systemForm.secretHeader)"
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
          </app-field>
        }
        @if (m.scheme === 'BODY_SIGNATURE') {
          <div class="grid gap-4.5 md:grid-cols-2 md:gap-x-4">
            <app-field
              name="Signature header"
              for="webhook-signature-header"
              [error]="shownError(systemForm.signatureHeader)"
            >
              <input
                hlmInput
                id="webhook-signature-header"
                class="font-mono"
                autocomplete="off"
                spellcheck="false"
                placeholder="Linear-Signature"
                [formField]="systemForm.signatureHeader"
              />
            </app-field>
            <app-field name="Written as" labelId="webhook-encoding-label">
              <app-segmented
                inputId="webhook-signature-encoding"
                labelledBy="webhook-encoding-label"
                [options]="encodings"
                [value]="m.signatureEncoding"
                (valueChange)="setSignatureEncoding($any($event))"
              />
            </app-field>
            <app-field
              name="Text before it"
              for="webhook-signature-prefix"
              [error]="shownError(systemForm.signaturePrefix)"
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
            </app-field>
            <app-field
              name="Delivery ID header"
              for="webhook-delivery-id-header"
              [error]="shownError(systemForm.deliveryIdHeader)"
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
            </app-field>
          </div>
          <app-field
            name="Time it was sent, in the body"
            for="webhook-signature-timestamp"
            hint="A JSON Pointer. With it, a delivery sent more than 5 minutes from now is refused. Leave it empty if the body has only the time of the event."
            [error]="shownError(systemForm.signatureTimestamp)"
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
          </app-field>
        }
        <app-field
          name="Deliveries a minute"
          for="webhook-rate"
          [hint]="
            'More are refused, and the sender tries again. ' +
            (ownLimit()
              ? 'It can be changed, not taken away.'
              : 'Empty: as the company, in Settings.')
          "
          [error]="shownError(systemForm.maxPerMinute)"
        >
          <input
            hlmInput
            id="webhook-rate"
            inputmode="numeric"
            autocomplete="off"
            placeholder="As the company"
            [formField]="systemForm.maxPerMinute"
          />
        </app-field>
      }

      @if (m.kind === 'MCP' && networks().length) {
        <app-field
          name="Network"
          for="system-network"
          hintId="system-network-hint"
          [hint]="networkHint()"
        >
          <hlm-native-select
            selectId="system-network"
            [value]="m.network"
            (valueChange)="setNetwork($event ?? '')"
          >
            @for (choice of networks(); track choice.value) {
              <option [value]="choice.value">{{ choice.label }}</option>
            }
          </hlm-native-select>
        </app-field>
      }

      @if (asksAuthHeader()) {
        <app-field
          name="Token header"
          for="system-auth-header"
          hint="The header an account’s token goes in. Empty: Authorization: Bearer."
          [error]="shownError(systemForm.authHeader)"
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
        </app-field>
      }

      <app-field name="Security level" for="system-security-level" [hint]="levelHint()">
        <hlm-native-select
          selectId="system-security-level"
          [value]="m.securityLevel"
          (valueChange)="setSecurityLevel($event)"
        >
          @for (level of levels; track level) {
            <option [value]="level">{{ levelLabels[level] }}</option>
          }
        </hlm-native-select>
      </app-field>

      @if (polled()) {
        <app-field
          name="Check for changes every"
          for="system-poll-interval"
          hint="For its triggers. More often reacts sooner and uses more of its rate limit."
          [error]="shownError(systemForm.pollIntervalSeconds)"
        >
          <hlm-native-select
            selectId="system-poll-interval"
            [value]="interval()"
            (valueChange)="setInterval($event)"
          >
            @for (choice of intervals(); track choice.value) {
              <option [value]="choice.value">{{ choice.label }}</option>
            }
          </hlm-native-select>
        </app-field>
      }
    </ng-template>
  `,
})
export class SystemForm {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);

  /** The system to change; null for a new one of `kind`. */
  readonly system = input<ExternalSystem | null>(null);
  readonly kind = input<SystemKind | null>(null);
  readonly saved = output<ExternalSystem>();
  /** Where a new one runs was picked: the same product's other kind. */
  readonly kindPicked = output<SystemKind>();
  /** `kind`, or the one just picked, which `kind` follows once the page's address has. */
  protected readonly chosen = linkedSignal(() => this.kind());
  /** The kind the form of a new one started with. */
  private started: SystemKind | null = null;

  protected readonly shownError = shownError;
  protected readonly transports = TRANSPORTS;
  protected readonly schemes = SCHEMES;
  protected readonly senders = SENDERS;
  protected readonly senderNames = joinWords(SENDERS.map((sender) => sender.name));
  protected readonly encodings: SegmentedOption[] = [...SIGNATURE_ENCODINGS];
  protected readonly levels = LEVELS;
  protected readonly levelLabels = SECURITY_LEVEL_LABELS;

  protected readonly model = signal<SystemModel>(newModel('MCP'));
  protected readonly formError = signal<string | null>(null);
  /** The fold of a new system's rare fields. */
  protected readonly more = signal(false);
  /** The sender a new webhook is filled in for; empty for another. */
  protected readonly sender = signal('');

  protected readonly info = computed(() => systemKind(this.model().kind));
  protected readonly variants = computed<SegmentedOption[] | null>(() => {
    const kind = this.model().kind;
    const found = VARIANTS.find((v) => v.cloud === kind || v.own === kind);
    return found
      ? [
          { value: found.cloud, label: found.name },
          { value: found.own, label: 'Our own server' },
        ]
      : null;
  });
  /** A tracker or a code host whose changes triggers watch. */
  protected readonly polled = computed(
    () => readsOnInterval(this.model().kind) && this.model().kind !== 'FEED',
  );
  /** An address is typed for a new system, and later only for an MCP server or a feed. */
  protected readonly addressChanges = computed(() => {
    const system = this.system();
    return !system || system.kind === 'MCP' || system.kind === 'FEED';
  });
  protected readonly addressHint = computed(() => {
    const hint = this.info().baseUrl?.hint ?? '';
    if (!this.system()) return hint;
    return this.addressChanges()
      ? hint
      : 'It never changes: an account’s token is sent only where it was connected.';
  });
  protected readonly namePlaceholder = computed(() => {
    switch (this.model().kind) {
      case 'MCP':
        return 'Docs';
      case 'GIT':
        return 'Infra Git';
      case 'WEBHOOK':
        return 'Sentry';
      case 'FEED':
        return 'CVEs';
      default:
        return this.info().label;
    }
  });
  protected readonly nameHint = computed(() => {
    const system = this.system();
    if (system) {
      return this.info().tools
        ? `In a run its tools stay named ${system.handle}_…, whatever it is called.`
        : '';
    }
    return this.model().kind === 'GIT' ? 'You add its repositories one by one afterwards.' : '';
  });
  protected readonly schemeHint = computed(
    () => SCHEMES.find((scheme) => scheme.value === this.model().scheme)?.description ?? '',
  );
  protected readonly levelHint = computed(() => {
    const level = this.model().securityLevel;
    const hint = SECURITY_LEVEL_HINTS[level];
    return level === 'STANDARD'
      ? hint
      : `${hint} Conversations that use it keep its level, and so do their memory notes.`;
  });
  /** What the fold holds, in words. */
  protected readonly moreLine = computed(() => {
    const parts: string[] = [];
    const { kind, scheme } = this.model();
    if (kind === 'WEBHOOK') {
      if (scheme === 'BODY_SIGNATURE') parts.push('where the signature is');
      if (scheme === 'SECRET_HEADER') parts.push('the header');
      parts.push('deliveries a minute');
    }
    if (kind === 'MCP' && this.networks().length) parts.push('network');
    if (this.asksAuthHeader()) parts.push('token header');
    parts.push('security level');
    if (this.polled()) parts.push('how often it is checked');
    return capitalised(parts.join(', '));
  });

  // --- How often it is read ---------------------------------------------------------------------

  protected readonly interval = computed(
    () => this.model().pollIntervalSeconds || String(pollDefault(this.model().kind)),
  );
  /** The usual intervals, and the one the system has. */
  protected readonly intervals = computed(() => {
    const own = this.system()?.pollIntervalSeconds;
    const all = own && !POLL_INTERVALS.includes(own) ? [...POLL_INTERVALS, own] : POLL_INTERVALS;
    return [...all]
      .sort((a, b) => a - b)
      .map((seconds) => ({
        value: String(seconds),
        label: capitalised(pollIntervalPhrase(seconds)),
      }));
  });

  // --- The networks of an MCP server ------------------------------------------------------------

  /**
   * The networks the deployment declares for the company (ADR-0122), for a company MCP server alone:
   * no other kind, and no personal server, goes through one. None when they cannot be read: the
   * select is then not shown, and nothing changes.
   */
  private readonly declaredRes = resource({
    params: () =>
      (this.system()?.kind ?? this.chosen()) === 'MCP' && !this.system()?.personal
        ? this.current.id()
        : undefined,
    loader: ({ params: companyId }) => this.api.invoke(listNetworks, { companyId }),
  });
  private readonly declared = computed(() =>
    this.declaredRes.hasValue() ? this.declaredRes.value().items : [],
  );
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
    const through = `Through ${network.name}: its gateway reaches the address on that network and finds its host there.`;
    return network.allowHttp ? through : `${through} An https address only.`;
  });

  /**
   * The header a token goes in is asked for where one may be sent: not for a new MCP server that
   * needs no account. A change keeps it, since such a server may still hold credentials.
   */
  protected readonly asksAuthHeader = computed(
    () => this.info().authHeader && (!!this.system() || this.model().accountsRequired),
  );
  /** A change that gives the MCP server a new endpoint: the form warns what goes with the old one. */
  protected readonly moves = computed(() => {
    const system = this.system();
    return !!system && movesEndpoint(this.model(), system);
  });
  protected readonly losesToken = computed(() => {
    const system = this.system();
    return !!system && losesFeedToken(this.model(), system);
  });

  protected readonly systemForm = form(this.model, (path) => {
    required(path.name, { message: 'Enter a name.' });
    maxLength(path.name, 100, { message: 'At most 100 characters.' });
    required(path.baseUrl, {
      message: 'Enter the address.',
      when: ({ valueOf }) => this.addressChanges() && !!systemKind(valueOf(path.kind)).baseUrl,
    });
    maxLength(path.baseUrl, 500, { message: 'At most 500 characters.' });
    pattern(path.baseUrl, BASE_URL_PATTERN, {
      message: 'Enter an https address, such as https://jira.example.com.',
      when: ({ value, valueOf }) =>
        this.addressChanges() && valueOf(path.kind) !== 'FEED' && value().trim() !== '',
    });
    // A feed's URL keeps its query (ADR-0129): https://example.com/feed?lang=en.
    pattern(path.baseUrl, FEED_URL_PATTERN, {
      message: 'An https URL, such as https://example.com/feed.xml.',
      when: ({ value, valueOf }) =>
        this.addressChanges() && valueOf(path.kind) === 'FEED' && value().trim() !== '',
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
      if (!text && !this.ownLimit()) return undefined;
      const n = Number(text);
      return Number.isInteger(n) && n >= 1 && n <= 6000
        ? undefined
        : { kind: 'range', message: 'A whole number from 1 to 6000.' };
    });
    pattern(path.authHeader, HEADER_NAME_PATTERN, {
      message: 'A header name: letters, digits and dashes, no colon or spaces.',
      when: ({ value }) => this.asksAuthHeader() && value().trim() !== '',
    });
  });
  readonly busy = computed(() => this.systemForm().submitting());
  /** A webhook keeps a limit of its own once it has one: the server reads none as no change. */
  protected readonly ownLimit = computed(() => this.system()?.webhook?.maxPerMinute != null);

  constructor() {
    effect(() => {
      const system = this.system();
      const kind = this.kind();
      untracked(() => {
        if (system || kind !== this.started) this.start(system, kind);
      });
    });
  }

  /** Starts over from the system to change, or from nothing; the name typed stays with a new kind. */
  private start(system: ExternalSystem | null, kind: SystemKind | null): void {
    this.started = system ? null : kind;
    const before = this.model();
    const typed = this.systemForm.name().dirty() ? before.name : null;
    if (system) {
      this.model.set(modelOf(system));
    } else if (kind) {
      const fresh = newModel(kind);
      this.model.set({
        ...fresh,
        name: typed ?? fresh.name,
        securityLevel: before.securityLevel,
      });
    }
    this.systemForm().reset();
    this.formError.set(null);
    this.sender.set('');
  }

  /** Starts over at once: later, it would take away what was typed meanwhile. */
  protected pickKind(kind: SystemKind): void {
    this.chosen.set(kind);
    this.start(null, kind);
    this.kindPicked.emit(kind);
  }

  protected setNetwork(network: string): void {
    this.model.update((m) => ({ ...m, network }));
  }

  protected setSecurityLevel(value: string | null | undefined): void {
    const level = LEVELS.find((candidate) => candidate === value) ?? 'STANDARD';
    this.model.update((m) => ({ ...m, securityLevel: level }));
  }

  protected setNoAccount(noAccount: boolean): void {
    this.model.update((m) => ({ ...m, accountsRequired: !noAccount }));
  }

  protected setTransport(transport: Transport): void {
    this.model.update((m) => ({ ...m, transport }));
  }

  protected setInterval(seconds: string | null | undefined): void {
    this.model.update((m) => ({ ...m, pollIntervalSeconds: seconds ?? '' }));
  }

  protected setScheme(scheme: WebhookScheme): void {
    this.model.update((m) => ({ ...m, scheme }));
    // Its header must be typed, and stands in the fold.
    if (scheme === 'BODY_SIGNATURE') this.more.set(true);
  }

  /** A sender people use: its signature's fields as its documentation says, and its name. */
  protected setSender(name: string): void {
    const before = this.sender();
    const known = SENDERS.find((sender) => sender.name === name);
    this.sender.set(name);
    this.model.update((m) => ({
      ...m,
      ...signatureFields(known?.signature),
      scheme: known ? 'BODY_SIGNATURE' : 'STANDARD',
      name: !m.name.trim() || m.name === before ? name : m.name,
    }));
  }

  protected setSignatureEncoding(signatureEncoding: SignatureEncoding): void {
    this.model.update((m) => ({ ...m, signatureEncoding }));
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    const companyId = this.current.id();
    if (!companyId || this.busy()) return;
    this.formError.set(null);
    const existing = this.system();
    const done = await submit(this.systemForm, async () => {
      try {
        const saved = existing
          ? await this.api.invoke(updateSystem, {
              companyId,
              systemId: existing.id,
              body: systemChanges(this.model(), existing),
            })
          : await this.api.invoke(createSystem, {
              companyId,
              body: createBody(this.model(), this.model().kind),
            });
        this.saved.emit(saved);
        return undefined;
      } catch (error) {
        const failure = mapSubmissionError(this.systemForm, error, {
          codeFields: {
            DUPLICATE_SYSTEM_NAME: 'name',
            INVALID_BASE_URL: 'baseUrl',
            CHAT_WORKSPACE_TAKEN: 'tenantId',
            // A network the deployment no longer declares, or another company's.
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
    if (!done) this.showWrong();
  }

  /** The first wrong field takes the focus, out of the fold if it stands there. */
  private showWrong(): void {
    const names = Object.keys(FIELD_IDS) as TypedField[];
    const wrong = names.find((name) => this.systemForm[name]().invalid());
    if (!wrong) return;
    if (FOLDED.has(wrong) || (wrong === 'pollIntervalSeconds' && this.polled())) {
      this.more.set(true);
    }
    afterNextRender(() => this.document.getElementById(FIELD_IDS[wrong])?.focus(), {
      injector: this.injector,
    });
  }
}
