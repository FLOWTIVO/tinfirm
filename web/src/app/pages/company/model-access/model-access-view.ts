import type {
  ModelAccessUpdateRequest,
  ModelAccessView,
  ModelGateway,
  ModelGatewayVendor,
  ModelKeyStatus,
  ModelSettings,
  ModelSettingsRequest,
} from '../../../api/generated/models';
import { parseThresholds } from '../../../shared/governance-labels';
import { formatDay, formatPeriod, formatUsd, shortUsd } from '../../../shared/labels';
import { joinWords, withPeriod } from '../../../shared/words';

/**
 * The words of Models and spend (ADR-0146): the company's gateway, everyone's budget, period and
 * models, and each principal's budget. Pure functions, so that every state of the API is tested as a
 * table.
 */

/** Where the company's gateway stands, from `ModelSettings` alone. */
export type GatewayState = 'NOT_CONFIGURED' | 'UNTESTED' | 'CHANGED' | 'FAILED' | 'READY';

export function gatewayState(settings: ModelSettings): GatewayState {
  if (!settings.configured) return 'NOT_CONFIGURED';
  if (settings.relayEnabled) return 'READY';
  if (settings.lastError) return 'FAILED';
  return settings.testedAt ? 'CHANGED' : 'UNTESTED';
}

/** The gateway's state in a word, with what it means for the work that budgets pay for. */
export interface GatewayStatusView {
  readonly state: GatewayState;
  /** Orange where an admin must set it up or test it; red for a failed test. */
  readonly tone: 'human' | 'fail' | 'good';
  readonly title: string;
  readonly text: string;
}

export function gatewayStatus(settings: ModelSettings): GatewayStatusView {
  const state = gatewayState(settings);
  switch (state) {
    case 'NOT_CONFIGURED':
      return {
        state,
        tone: 'human',
        title: 'No model gateway yet',
        text: 'Agents reach the models through it. Until one is set up and tested, every new conversation is refused.',
      };
    case 'UNTESTED':
      return {
        state,
        tone: 'human',
        title: 'Not tested',
        text: 'Until a test passes, nothing is paid by a budget, and new conversations on a budget are refused.',
      };
    case 'CHANGED':
      return {
        state,
        tone: 'human',
        title: 'Test it again',
        text: 'The gateway or its admin key changed since its last test. Nothing is paid by a budget until a test passes.',
      };
    case 'FAILED':
      return {
        state,
        tone: 'fail',
        title: 'The last test failed',
        text: failedText(settings.lastError ?? 'The gateway did not answer as expected'),
      };
    case 'READY':
      return {
        state,
        tone: 'good',
        title: 'Ready',
        text: 'Turns paid by a budget may start.',
      };
  }
}

/** Why a test failed, and what that means. */
export function failedText(reason: string): string {
  return `${withPeriod(reason)} Nothing is paid by a budget until a test passes.`;
}

/** Where the keys come from: each gateway as the page offers it, and what an admin does for it. */
export const GATEWAY_LABELS: Record<ModelGateway, string> = {
  BUNDLED: 'The LiteLLM of this deployment',
  EXTERNAL: 'Your own LiteLLM',
  PROVIDED: 'Keys from your gateway',
};

export const GATEWAY_NOTES: Record<ModelGateway, string> = {
  BUNDLED: 'Nothing to enter',
  EXTERNAL: 'Tinfirm makes a key for each person',
  PROVIDED: 'You paste a key for each person',
};

/** A provided gateway's product, as the form names it (ADR-0094). */
export const VENDOR_LABELS: Record<ModelGatewayVendor, string> = {
  LITELLM: 'LiteLLM',
  GENERIC: 'Another gateway',
};

/**
 * Where a key the gateway team made stands (ADR-0094): "No key yet: …", or "Entered by an admin ·
 * ends in …abcd · 3 Oct 2026".
 */
export function providedKeyState(view: ModelAccessView | null | undefined): string {
  if (!view?.keyProvided) {
    return 'No key yet: until one is entered, the work it pays for waits.';
  }
  const who = view.keyProvidedBySelf ? 'Entered by its holder' : 'Entered by an admin';
  const end = view.keyHint ? ` · ends in …${view.keyHint}` : '';
  const day = view.keyProvidedAt ? ` · ${formatDay(view.keyProvidedAt)}` : '';
  return `${who}${end}${day}`;
}

// --- The budget period ---------------------------------------------------------------------------

/** The units of Tinfirm's budget period, which the gateway's adapter writes in its own terms. */
export type PeriodUnit = 'h' | 'd' | 'w' | 'mo';

export const PERIOD_UNITS: readonly { value: PeriodUnit; one: string; many: string }[] = [
  { value: 'h', one: 'hour', many: 'hours' },
  { value: 'd', one: 'day', many: 'days' },
  { value: 'w', one: 'week', many: 'weeks' },
  { value: 'mo', one: 'month', many: 'months' },
];

const PERIOD = /^([1-9][0-9]{0,3})(h|d|w|mo)$/;

/** `30d` → 30 days; null for what is no budget period. */
export function parsePeriod(value: string): { count: number; unit: PeriodUnit } | null {
  const match = PERIOD.exec(value.trim());
  return match ? { count: Number(match[1]), unit: match[2] as PeriodUnit } : null;
}

/** `30d` → "30 days", `1mo` → "month" (the shared words of a budget's period). */
export function periodPhrase(value: string): string {
  return formatPeriod(value);
}

/** "$50 every 30 days". */
export function budgetPhrase(budgetUsd: number, period: string): string {
  return `${shortUsd(budgetUsd)} every ${periodPhrase(period)}`;
}

/** "Every model", "Only claude-haiku-4-5", or "Only 3 models". */
export function modelsPhrase(models: readonly string[]): string {
  if (models.length === 0) return 'Every model';
  return models.length === 1 ? `Only ${models[0]}` : `Only ${models.length} models`;
}

/** "80%", "80% and 100%": when a person is told of their own budget. */
export function alertsPhrase(thresholds: readonly number[] | null | undefined): string {
  return joinWords((thresholds ?? DEFAULT_THRESHOLDS).map((percent) => `${percent}%`));
}

/** What a company that never changed its alerts has. */
export const DEFAULT_THRESHOLDS: readonly number[] = [80, 100];

// --- The settings form ---------------------------------------------------------------------------

export interface SettingsForm {
  gateway: ModelGateway;
  adminUrl: string;
  /** Write-only: empty keeps the stored key. */
  adminKey: string;
  /** A gateway whose keys its team provides (ADR-0094): its model URL, its product, members' own keys. */
  modelUrl: string;
  vendor: ModelGatewayVendor;
  memberKeys: boolean;
  budget: string;
  periodCount: string;
  periodUnit: PeriodUnit;
  /** Only the models picked; off, every model the gateway serves. */
  modelsLimited: boolean;
  models: string[];
  /** The budget alerts' percentages as typed, "80, 100" (package 6, §5.3). */
  thresholds: string;
  /** The company's monthly alert amount as typed; empty for none. */
  monthlyAlert: string;
}

export function settingsForm(settings: ModelSettings): SettingsForm {
  const period = parsePeriod(settings.budgetPeriod) ?? { count: 30, unit: 'd' as const };
  return {
    gateway: settings.configured || settings.bundledAvailable ? settings.gateway : 'EXTERNAL',
    adminUrl: settings.adminUrl ?? '',
    adminKey: '',
    modelUrl: settings.modelUrl ?? '',
    vendor: settings.gateway === 'PROVIDED' ? settings.vendor : 'GENERIC',
    memberKeys: settings.memberKeys,
    budget: String(settings.defaultBudgetUsd),
    periodCount: String(period.count),
    periodUnit: period.unit,
    modelsLimited: settings.defaultModels.length > 0,
    models: [...settings.defaultModels],
    thresholds: (settings.budgetAlertThresholds ?? DEFAULT_THRESHOLDS).join(', '),
    monthlyAlert:
      settings.monthlyAlertUsd === null || settings.monthlyAlertUsd === undefined
        ? ''
        : String(settings.monthlyAlertUsd),
  };
}

/**
 * Whether the form must carry an admin key, as the server says (400 otherwise): an external gateway
 * entered for the first time, switched to from the bundled one, at a new URL, or without a stored key.
 */
export function adminKeyRequired(form: SettingsForm, settings: ModelSettings): boolean {
  if (form.gateway !== 'EXTERNAL') return false;
  return (
    !settings.configured ||
    settings.gateway !== 'EXTERNAL' ||
    !settings.adminKeySet ||
    (settings.adminUrl ?? '') !== form.adminUrl.trim()
  );
}

/** The form's problems, by field; empty when it may be sent. */
export function settingsErrors(
  form: SettingsForm,
  settings: ModelSettings,
): Partial<Record<SettingsField, string>> {
  const errors: Partial<Record<SettingsField, string>> = {};
  if (form.gateway === 'EXTERNAL') {
    const url = form.adminUrl.trim();
    if (!url) errors.adminUrl = 'Enter the admin URL of your LiteLLM.';
    else if (!/^https?:\/\/[^\s/]+\S*$/.test(url) || url.length > 500) {
      errors.adminUrl = 'Enter an https URL, such as https://litellm.example.com.';
    }
    if (adminKeyRequired(form, settings) && !form.adminKey.trim()) {
      errors.adminKey = 'Enter the master or admin key: it goes with the URL.';
    }
  }
  if (form.gateway === 'PROVIDED') {
    const url = form.modelUrl.trim();
    if (!url) errors.modelUrl = 'Enter the model URL of your gateway.';
    else if (!/^https?:\/\/[^\s/]+\S*$/.test(url) || url.length > 500) {
      errors.modelUrl = 'Enter an https URL, such as https://ai-gateway.example.com.';
    }
  }
  if (parseUsd(form.budget) === null) {
    errors.budget = 'Enter an amount from 0 to 1,000,000, such as 50 or 12.50.';
  }
  if (!/^[1-9][0-9]{0,3}$/.test(form.periodCount.trim())) {
    errors.period = 'Enter a whole number from 1 to 9999.';
  }
  if (form.modelsLimited && form.models.length === 0) {
    errors.models = 'Pick at least one model, or allow every model.';
  }
  if (parseThresholds(form.thresholds) === null) {
    errors.thresholds = 'Enter 1 to 3 different percentages from 1 to 100, such as 80, 100.';
  }
  if (form.monthlyAlert.trim() && parseAlertUsd(form.monthlyAlert) === null) {
    errors.monthlyAlert = 'Enter an amount in USD, such as 2000, or leave it empty.';
  }
  return errors;
}

/** The fields the settings form checks. */
export type SettingsField =
  | 'adminUrl'
  | 'adminKey'
  | 'modelUrl'
  | 'budget'
  | 'period'
  | 'models'
  | 'thresholds'
  | 'monthlyAlert';

/** The company's monthly alert in USD as typed: 0 to 1 000 000 000, at most two decimals, or null. */
export function parseAlertUsd(value: string): number | null {
  const text = value.trim().replace(/^\$/, '').replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const amount = Number(text);
  return amount >= 0 && amount <= 1_000_000_000 ? amount : null;
}

/** A budget in USD as typed: a number from 0 to 1 000 000 with at most two decimals, or null. */
export function parseUsd(value: string): number | null {
  const text = value.trim().replace(/^\$/, '');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const amount = Number(text);
  return amount >= 0 && amount <= 1_000_000 ? amount : null;
}

/**
 * The request a valid form sends. The alert thresholds and the company's monthly alert (package 6,
 * §5.3) go only when they differ from what is `stored`; an emptied monthly alert is removed with
 * `clearMonthlyAlert`. Without `stored`, they go whenever they are set.
 */
export function settingsRequest(form: SettingsForm, stored?: ModelSettings): ModelSettingsRequest {
  const request: ModelSettingsRequest = {
    gateway: form.gateway,
    defaultBudgetUsd: parseUsd(form.budget) ?? 0,
    budgetPeriod: `${Number(form.periodCount)}${form.periodUnit}`,
    defaultModels: form.modelsLimited ? [...form.models] : [],
  };
  const thresholds = parseThresholds(form.thresholds);
  const storedThresholds = stored?.budgetAlertThresholds ?? DEFAULT_THRESHOLDS;
  if (thresholds && (!stored || thresholds.join() !== storedThresholds.join())) {
    request.budgetAlertThresholds = thresholds;
  }
  const monthly = form.monthlyAlert.trim() ? parseAlertUsd(form.monthlyAlert) : null;
  const storedMonthly = stored?.monthlyAlertUsd ?? null;
  if (monthly !== null && monthly !== storedMonthly) request.monthlyAlertUsd = monthly;
  else if (!form.monthlyAlert.trim() && storedMonthly !== null) request.clearMonthlyAlert = true;
  if (form.gateway === 'EXTERNAL') {
    request.adminUrl = form.adminUrl.trim();
    if (form.adminKey.trim()) request.adminKey = form.adminKey.trim();
  }
  if (form.gateway === 'PROVIDED') {
    request.modelUrl = form.modelUrl.trim();
    request.vendor = form.vendor;
    request.memberKeys = form.memberKeys;
  }
  return request;
}

// --- What changed ---------------------------------------------------------------------------------

/** A setting of the form that may differ from what is stored. */
export type SettingsChange =
  | 'gateway'
  | 'adminUrl'
  | 'adminKey'
  | 'modelUrl'
  | 'vendor'
  | 'memberKeys'
  | 'budget'
  | 'period'
  | 'models'
  | 'thresholds'
  | 'monthlyAlert';

/** What belongs to the gateway; the rest is everyone's budget and the alerts. */
export const GATEWAY_FIELDS: readonly (SettingsChange | SettingsField)[] = [
  'gateway',
  'adminUrl',
  'adminKey',
  'modelUrl',
  'vendor',
  'memberKeys',
];

/** What the form changes from the stored settings. */
export function settingsChanges(form: SettingsForm, settings: ModelSettings): SettingsChange[] {
  const stored = settingsForm(settings);
  const external = form.gateway === 'EXTERNAL';
  const provided = form.gateway === 'PROVIDED';
  const budget = parseUsd(form.budget);
  const period = `${Number(form.periodCount.trim())}${form.periodUnit}`;
  const sameModels =
    form.modelsLimited === stored.modelsLimited &&
    (!form.modelsLimited || [...form.models].sort().join() === [...stored.models].sort().join());
  const thresholds = parseThresholds(form.thresholds);
  const monthlyText = form.monthlyAlert.trim();
  const monthly = monthlyText ? parseAlertUsd(monthlyText) : null;
  const changed: Record<SettingsChange, boolean> = {
    gateway: form.gateway !== stored.gateway,
    adminUrl: external && form.adminUrl.trim() !== stored.adminUrl,
    adminKey: external && !!form.adminKey.trim(),
    modelUrl: provided && form.modelUrl.trim() !== stored.modelUrl,
    vendor: provided && form.vendor !== stored.vendor,
    memberKeys: provided && form.memberKeys !== stored.memberKeys,
    budget:
      budget === null ? form.budget.trim() !== stored.budget : budget !== settings.defaultBudgetUsd,
    period: !/^[1-9][0-9]{0,3}$/.test(form.periodCount.trim()) || period !== settings.budgetPeriod,
    models: !sameModels,
    thresholds:
      thresholds === null
        ? form.thresholds.trim() !== stored.thresholds
        : thresholds.join() !== (settings.budgetAlertThresholds ?? DEFAULT_THRESHOLDS).join(),
    monthlyAlert:
      monthlyText && monthly === null
        ? true
        : (monthly ?? null) !== (settings.monthlyAlertUsd ?? null),
  };
  return (Object.keys(changed) as SettingsChange[]).filter((key) => changed[key]);
}

/** A principal whose key a change of the defaults may reach. */
export interface ReachedPrincipal {
  readonly name: string;
  /** A member's own values are "their own"; a service account's "its own". */
  readonly member: boolean;
  readonly access: ModelAccessView;
}

/** "A, B and C"; past `max` names, "A, B, C and 4 more". */
export function namesPhrase(names: readonly string[], max = 4): string {
  return names.length > max
    ? joinWords([...names.slice(0, max - 1), `${names.length - max + 1} more`])
    : joinWords(names);
}

/**
 * Which keys saving the changed defaults reaches at once: those without their own budget for a new
 * budget, every key for a new period, those without their own models for new models. Null when it
 * reaches none, or while the defaults cannot be saved.
 */
export function reachPhrase(
  changes: readonly SettingsChange[],
  principals: readonly ReachedPrincipal[],
): string | null {
  const budget = changes.includes('budget');
  const period = changes.includes('period');
  const models = changes.includes('models');
  if (!budget && !period && !models) return null;
  const keyed = principals.filter((p) => !!p.access.keyStatus);
  const reaches = (p: ReachedPrincipal) =>
    (budget && !p.access.budgetOverridden) || period || (models && !p.access.modelsOverridden);
  const reached = keyed.filter(reaches);
  if (reached.length === 0) return null;
  const kept = keyed.filter((p) => !reaches(p));
  let text = `Changes the ${reached.length === 1 ? 'key' : 'keys'} of ${namesPhrase(reached.map((p) => p.name))} at once.`;
  if (kept.length) {
    const keeps =
      kept.length === 1 ? (kept[0].member ? 'keeps their own' : 'keeps its own') : 'keep their own';
    text += ` ${namesPhrase(kept.map((p) => p.name))} ${keeps}.`;
  }
  return text;
}

/**
 * The models a picker offers: the gateway's, then those picked or stored that it no longer serves
 * (`served` false), so that nothing stored is dropped unseen.
 */
export function modelChoices(
  served: readonly string[],
  picked: readonly string[],
): { name: string; served: boolean }[] {
  const known = new Set(served);
  return [
    ...served.map((name) => ({ name, served: true })),
    ...picked.filter((name) => !known.has(name)).map((name) => ({ name, served: false })),
  ];
}

// --- A principal's budget ------------------------------------------------------------------------

/** How much of a budget is spent: below 80 % it is fine, from 80 % near its limit, then spent. */
export type BudgetState = 'ok' | 'near' | 'spent';

/** The share of a budget at which it is near its limit. */
export const NEAR_LIMIT = 0.8;

/** A principal's budget as its bar shows it. */
export interface BudgetMeter {
  readonly state: BudgetState;
  /** 0 to 1, the bar's share. */
  readonly share: number;
  readonly tone: 'muted' | 'warn' | 'fail';
  /** "$43.10", of "$50". */
  readonly spent: string;
  readonly limit: string;
}

/**
 * A budget's bar (`spentUsd` against `budgetUsd`): neutral below 80 %, amber from 80 %, red once
 * spent, when the gateway refuses new turns until the reset. `budgetUsd` overrides the budget, for a
 * panel that shows the one being typed.
 */
export function budgetMeter(view: ModelAccessView, budgetUsd = view.budgetUsd): BudgetMeter {
  const spent = view.spentUsd ?? 0;
  const ratio = budgetUsd > 0 ? spent / budgetUsd : view.spentUsd == null ? 0 : 1;
  const state: BudgetState =
    view.keyStatus === 'BUDGET_SPENT' || ratio >= 1 ? 'spent' : ratio >= NEAR_LIMIT ? 'near' : 'ok';
  return {
    state,
    share: state === 'spent' ? 1 : ratio,
    tone: state === 'spent' ? 'fail' : state === 'near' ? 'warn' : 'muted',
    spent: formatUsd(spent),
    limit: shortUsd(budgetUsd),
  };
}

/** What a budget's row says first: how much of it is spent, or what is wrong with its key. */
export function budgetStateText(view: ModelAccessView): {
  tone: 'warn' | 'fail' | 'muted';
  text: string;
} | null {
  const status: ModelKeyStatus | null | undefined = view.keyStatus;
  if (status === 'BLOCKED') return { tone: 'muted', text: 'Blocked while suspended' };
  if (status === 'ERROR') {
    return { tone: 'fail', text: view.lastError ? `Key error: ${view.lastError}` : 'Key error' };
  }
  if (!status) {
    return {
      tone: 'muted',
      text: view.gatewayConfigured ? 'No key yet' : 'No key until the gateway passes its test',
    };
  }
  const meter = budgetMeter(view);
  if (meter.state === 'spent') return { tone: 'fail', text: 'Spent' };
  return meter.state === 'near'
    ? { tone: 'warn', text: `${Math.round(meter.share * 100)}%` }
    : null;
}

/** The budget panel's choices: the company's default, or the principal's own. */
export interface BudgetForm {
  budgetOwn: boolean;
  budget: string;
  modelsOwn: boolean;
  models: string[];
}

export function budgetForm(view: ModelAccessView): BudgetForm {
  return {
    budgetOwn: view.budgetOverridden,
    budget: String(view.budgetUsd),
    modelsOwn: view.modelsOverridden,
    models: view.modelsOverridden ? [...view.models] : [],
  };
}

/**
 * What a PATCH must send to reach the form from the view; null when nothing changes. Back to the
 * default is `clear…`; an own value is sent when it is new or differs.
 */
export function budgetUpdate(
  view: ModelAccessView,
  form: BudgetForm,
): ModelAccessUpdateRequest | null {
  const update: ModelAccessUpdateRequest = {};
  if (form.budgetOwn) {
    const amount = parseUsd(form.budget);
    if (amount !== null && (!view.budgetOverridden || amount !== view.budgetUsd)) {
      update.budgetUsd = amount;
    }
  } else if (view.budgetOverridden) {
    update.clearBudget = true;
  }
  if (form.modelsOwn) {
    const same =
      view.modelsOverridden &&
      form.models.length === view.models.length &&
      form.models.every((m) => view.models.includes(m));
    if (!same) update.models = [...form.models];
  } else if (view.modelsOverridden) {
    update.clearModels = true;
  }
  return Object.keys(update).length ? update : null;
}
