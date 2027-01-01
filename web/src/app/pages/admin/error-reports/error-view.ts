import type {
  ErrorReport,
  ErrorReportDetail,
  ErrorReportFrame,
  ErrorReporting,
} from '../../../api/generated/models';
import { dayPhrase, shortClockTime } from '../../../shared/audit-event-view';

/** The words of the instance's errors. Pure functions, tested as tables. */

export const SOURCE_LABELS: Record<ErrorReport['source'], string> = {
  SERVER: 'Server',
  WEB: 'Web app',
};

/** What a person reads first: the message, else the exception's type. */
export function errorName(report: Pick<ErrorReport, 'title' | 'message'>): string {
  return report.message || report.title;
}

/** Where it broke, in machine text: its type where the message is its name, and the route. */
export function errorPlace(report: Pick<ErrorReport, 'title' | 'message' | 'route'>): string {
  return [report.message ? report.title : '', report.route ?? ''].filter(Boolean).join(' · ');
}

/** "Once", "14 times". */
export function times(count: number): string {
  return count === 1 ? 'Once' : `${count} times`;
}

/** Why the switch cannot be moved, if it cannot. */
export function sendingLocked(reporting: ErrorReporting): string {
  if (reporting.setBy === 'OPERATOR') {
    return 'Whoever runs this server sets it, with TINFIRM_ERROR_REPORTS.';
  }
  return reporting.destination
    ? ''
    : 'There is nowhere to send them: whoever runs this server sets that with TINFIRM_ERROR_REPORTS_DSN.';
}

/**
 * What the switch does and how it goes: "Each new error, every 15 minutes, to errors.flowtivo.com.
 * 2 wait, last sent at 08:45."
 */
export function sendingWords(reporting: ErrorReporting, now = new Date()): string {
  const { mode, destination, pending, lastDeliveryAt } = reporting;
  if (mode !== 'AUTOMATIC') {
    return 'They stay here. Download them to send them yourself.';
  }
  const waiting = `${pending === 0 ? 'None' : pending} ${pending > 1 ? 'wait' : 'waits'}`;
  return `Each new error, every 15 minutes${destination ? `, to ${destination}` : ''}. ${waiting}${
    lastDeliveryAt ? `, last sent ${when(lastDeliveryAt, now)}` : ''
  }.`;
}

function when(at: string, now: Date): string {
  const day = dayPhrase(new Date(at), now);
  return day === 'today' ? `at ${shortClockTime(at)}` : day;
}

/** "14 times since 11 Dec, first in 1.0.0". */
export function happened(report: ErrorReport, now = new Date()): string {
  const since = dayPhrase(new Date(report.firstSeenAt), now).replace(/^on /, '');
  return `${times(report.occurrences)}${report.occurrences === 1 ? ',' : ' since'} ${since}, first in ${report.firstVersion}`;
}

/** `at com.flowtivo.Turns.start (Turns.java:10)`, as a stack trace reads. */
export function frameText(frame: ErrorReportFrame): string {
  const where = [frame.file ?? '?', frame.line, frame.column]
    .filter((part) => part !== undefined && part !== null)
    .join(':');
  return `at ${frame.module ? `${frame.module}.` : ''}${frame.function ?? '?'} (${where})`;
}

export interface TraceLine {
  readonly text: string;
  /** Of Tinfirm's own code, or an exception; other frames are quiet. */
  readonly own: boolean;
}

/** The stack trace, the outermost exception first, then what caused it. */
export function traceLines(detail: ErrorReportDetail): TraceLine[] {
  return detail.exceptions.flatMap((exception, index) => [
    {
      text: `${index === 0 ? '' : 'Caused by '}${exception.type}${exception.message ? `: ${exception.message}` : ''}`,
      own: true,
    },
    ...exception.frames.map((frame) => ({ text: `  ${frameText(frame)}`, own: frame.inApp })),
  ]);
}
