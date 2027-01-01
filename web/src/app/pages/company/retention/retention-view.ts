import type {
  RetentionPeriods,
  RetentionPreview,
  RetentionSettings,
  RetentionSweepCounts,
} from '../../../api/generated/models';
import { countOf } from '../../../shared/governance-labels';
import { joinWords } from '../../../shared/words';

/**
 * The words and checks of the retention page (the package 6 contract, §3.7, §5.9; CONVENTIONS
 * §15.11). Pure, so that every period and every answer is tested as a table.
 */

/** The periods as typed: a number of days, or empty to keep for good where allowed. */
export interface PeriodsForm {
  runEventsDays: string;
  chatContentDays: string;
  contentDays: string;
  filesDays: string;
  memoryDays: string;
}

export type PeriodField = keyof PeriodsForm;

interface PeriodRule {
  readonly label: string;
  readonly what: string;
  readonly min: number;
  readonly max: number;
}

/** Every period may be empty, which keeps it for good (ADR-0077: Community keeps everything). */
export const PERIOD_RULES: Record<PeriodField, PeriodRule> = {
  contentDays: {
    label: 'Conversations',
    what: 'Titles, messages, answers and results',
    min: 30,
    max: 3650,
  },
  filesDays: {
    label: 'Files',
    what: 'Uploads, and what agents made',
    min: 7,
    max: 3650,
  },
  chatContentDays: {
    label: 'Chats and webhooks',
    what: 'The words of conversations from a chat, a webhook or a feed',
    min: 1,
    max: 3650,
  },
  runEventsDays: {
    label: 'Transcripts',
    what: 'Each step of a turn, its tool calls and their results',
    min: 7,
    max: 3650,
  },
  memoryDays: {
    label: 'Agents’ memory',
    what: 'Notes that no agent was shown since',
    min: 30,
    max: 3650,
  },
};

export const PERIOD_FIELDS: readonly PeriodField[] = [
  'contentDays',
  'filesDays',
  'chatContentDays',
  'runEventsDays',
  'memoryDays',
];

/**
 * A period as the server stores it: days, or null for kept for good. `memoryDays` says kept with 0
 * (CONVENTIONS §15.18), the others with null.
 */
export function storedDays(settings: RetentionPeriods, field: PeriodField): number | null {
  const days = settings[field];
  if (days === null || days === undefined) return null;
  return field === 'memoryDays' && days === 0 ? null : days;
}

export function periodsForm(settings: RetentionPeriods): PeriodsForm {
  const text = (field: PeriodField) => {
    const days = storedDays(settings, field);
    return days === null ? '' : String(days);
  };
  return {
    runEventsDays: text('runEventsDays'),
    chatContentDays: text('chatContentDays'),
    contentDays: text('contentDays'),
    filesDays: text('filesDays'),
    memoryDays: text('memoryDays'),
  };
}

/** The form's problems by field, as the server checks them (`400 RETENTION_INVALID`). */
export function periodErrors(form: PeriodsForm): Partial<Record<PeriodField, string>> {
  const errors: Partial<Record<PeriodField, string>> = {};
  for (const field of PERIOD_FIELDS) {
    const rule = PERIOD_RULES[field];
    const text = form[field].trim();
    if (!text) continue;
    const n = /^\d{1,4}$/.test(text) ? Number(text) : NaN;
    if (!(n >= rule.min && n <= rule.max)) {
      errors[field] = `${rule.min} to ${rule.max} days, or empty to keep it for good.`;
    }
  }
  const chat = form.chatContentDays.trim() ? Number(form.chatContentDays.trim()) : null;
  const content = form.contentDays.trim() ? Number(form.contentDays.trim()) : null;
  if (
    !errors.chatContentDays &&
    !errors.contentDays &&
    content !== null &&
    (chat === null || chat > content)
  ) {
    errors.chatContentDays = 'Not longer than conversations.';
  }
  return errors;
}

export function periodsRequest(form: PeriodsForm): RetentionPeriods {
  const days = (text: string) => (text.trim() ? Number(text.trim()) : null);
  return {
    runEventsDays: days(form.runEventsDays),
    chatContentDays: days(form.chatContentDays),
    contentDays: days(form.contentDays),
    filesDays: days(form.filesDays),
    // 0 keeps memory notes until they are deleted.
    memoryDays: days(form.memoryDays) ?? 0,
  };
}

/** The periods whose value differs from the saved one, in the form's order. */
export function changedPeriods(form: PeriodsForm, saved: PeriodsForm): PeriodField[] {
  return PERIOD_FIELDS.filter((field) => form[field].trim() !== saved[field]);
}

/**
 * The periods made shorter (a number for "keep" too): those that can make the next sweep remove
 * more. Lengthening one never does, so saving those alone needs no question.
 */
export function shortenedPeriods(form: PeriodsForm, saved: PeriodsForm): PeriodField[] {
  const days = (text: string) => (text.trim() ? Number(text.trim()) : Infinity);
  return PERIOD_FIELDS.filter((field) => days(form[field]) < days(saved[field]));
}

/** "365 days", or "for good" for an empty period. */
export function daysWords(days: string): string {
  const text = days.trim();
  if (!text) return 'for good';
  return text === '1' ? '1 day' : `${text} days`;
}

/** "Conversations: 180 days, was 365", "Files: for good, was 30 days". */
export function changePhrase(field: PeriodField, form: PeriodsForm, saved: PeriodsForm): string {
  const was = form[field].trim() && saved[field] ? saved[field] : daysWords(saved[field]);
  return `${PERIOD_RULES[field].label}: ${daysWords(form[field])}, was ${was}`;
}

/** What is asked before shorter periods are saved: of one by its name, of several together. */
export function shorterQuestion(
  fields: readonly PeriodField[],
  form: PeriodsForm,
): { heading: string; confirm: string } {
  const [field] = fields;
  if (fields.length !== 1 || !field) {
    return { heading: 'Keep less from now on?', confirm: 'Save the periods' };
  }
  const { label } = PERIOD_RULES[field];
  const name = `${label.charAt(0).toLowerCase()}${label.slice(1)}`;
  const days = daysWords(form[field]);
  return { heading: `Keep ${name} only ${days}?`, confirm: `Keep ${days}` };
}

/**
 * What the next sweep removes under the saved periods, in one sentence: the server's `nextSweep`,
 * counted as the preview counts its `current`, in the preview's words.
 */
export function duePhrase(settings: Pick<RetentionSettings, 'nextSweep'>): string {
  const words = sweepWords(settings.nextSweep);
  return words ? `The next daily sweep removes ${words}.` : 'The next daily sweep removes nothing.';
}

/**
 * The most of what a sweep removes, for one line: "the content of 31 conversations", or its first
 * kind where no conversation goes; "nothing".
 */
export function sweepHeadline(c: RetentionSweepCounts): string {
  return c.conversations
    ? `the content of ${countOf(c.conversations, 'conversation')}`
    : (sweepParts(c)[0] ?? 'nothing');
}

/** The same periods, as a request: the preview asks again only when they differ. */
export function samePeriods(a: RetentionPeriods | null, b: RetentionPeriods | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.runEventsDays === b.runEventsDays &&
    a.chatContentDays === b.chatContentDays &&
    (a.contentDays ?? null) === (b.contentDays ?? null) &&
    (a.filesDays ?? null) === (b.filesDays ?? null) &&
    (a.memoryDays ?? 0) === (b.memoryDays ?? 0)
  );
}

/**
 * What a sweep deletes, in words: "1,204 messages, 12 files and the content of 31 conversations";
 * null when nothing.
 */
export function sweepWords(c: RetentionSweepCounts): string | null {
  const parts = sweepParts(c);
  return parts.length ? joinWords(parts) : null;
}

/**
 * Each kind of what a sweep deletes, counted. Outputs' titles and turns' summaries go with a
 * conversation's content, and are named only when nothing else is.
 */
function sweepParts(c: RetentionSweepCounts): string[] {
  const parts = [
    c.messages && countOf(c.messages, 'message'),
    c.decisions && countOf(c.decisions, 'question or approval', 'questions and approvals'),
    c.files && countOf(c.files, 'file'),
    c.conversations && `the content of ${countOf(c.conversations, 'conversation')}`,
    c.runEvents && `the transcripts of ${countOf(c.runEvents, 'turn')}`,
    c.memoryNotes && countOf(c.memoryNotes, 'memory note'),
  ].filter((p): p is string => !!p);
  if (parts.length) return parts;
  return [
    c.outputs && countOf(c.outputs, 'output’s title', 'outputs’ titles'),
    c.runs && countOf(c.runs, 'turn’s summary', 'turns’ summaries'),
  ].filter((p): p is string => !!p);
}

/** The preview of changed periods, in the sentences of the line under them and of the question. */
export interface Forecast {
  /** The most of what the next sweep deletes under the periods as typed, for one line. */
  readonly headline: string;
  /** What the next sweep deletes under the periods as typed. */
  readonly proposed: string;
  /** The same under the saved periods. */
  readonly current: string;
  /** What the open legal holds keep from it; null when they keep nothing. */
  readonly held: string | null;
}

export function forecastOf(preview: RetentionPreview): Forecast {
  const proposed = sweepWords(preview.proposed);
  const current = sweepWords(preview.current);
  const held = sweepWords(preview.held);
  return {
    headline: sweepHeadline(preview.proposed),
    proposed: proposed
      ? `With these periods, the next sweep deletes ${proposed}.`
      : 'With these periods, the next sweep deletes nothing.',
    current: current ? `With the saved ones, ${current}.` : 'With the saved ones, nothing.',
    held: held ? `Legal holds keep ${held} from it.` : null,
  };
}
