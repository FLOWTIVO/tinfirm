import type { ErrorReporting } from '../../../api/generated/models';
import { anErrorReport, anErrorReporting } from '../../../testing/fixtures';
import {
  errorName,
  errorPlace,
  frameText,
  happened,
  sendingLocked,
  sendingWords,
  times,
  traceLines,
} from './error-view';

const NOW = new Date(2026, 9, 16, 12, 0);
const at = (day: number) => new Date(2026, 9, day, 8, 45).toISOString();

describe('the words of an error', () => {
  it('are its message, else its type, and where it broke', () => {
    const report = anErrorReport({ route: 'GET /x' });
    expect(errorName(report)).toBe('Issue <str> at <url>');
    expect(errorPlace(report)).toBe('java.lang.IllegalStateException · GET /x');
    const silent = anErrorReport({ message: '', route: null });
    expect(errorName(silent)).toBe('java.lang.IllegalStateException');
    expect(errorPlace(silent)).toBe('');
  });

  it('count how often it happened, and since when', () => {
    expect([1, 14].map(times)).toEqual(['Once', '14 times']);
    expect(happened(anErrorReport({ occurrences: 14, firstSeenAt: at(15) }), NOW)).toBe(
      '14 times since yesterday, first in 0.6.0',
    );
    expect(happened(anErrorReport({ occurrences: 1, firstSeenAt: at(16) }), NOW)).toBe(
      'Once, today, first in 0.6.0',
    );
  });

  it('read as a stack trace, Tinfirm’s own code apart', () => {
    expect(
      frameText({
        module: 'com.flowtivo.Turns',
        function: 'start',
        file: 'Turns.java',
        line: 10,
        inApp: true,
      }),
    ).toBe('at com.flowtivo.Turns.start (Turns.java:10)');
    expect(frameText({ inApp: false })).toBe('at ? (?)');
    const exception = (type: string, message: string, inApp: boolean) => ({
      type,
      message,
      frames: [{ module: 'a.B', function: 'c', file: 'B.java', line: 1, inApp }],
    });
    expect(
      traceLines({
        ...anErrorReport(),
        exceptions: [exception('Outer', 'broke', true), exception('Inner', '', false)],
      }),
    ).toEqual([
      { text: 'Outer: broke', own: true },
      { text: '  at a.B.c (B.java:1)', own: true },
      { text: 'Caused by Inner', own: true },
      { text: '  at a.B.c (B.java:1)', own: false },
    ]);
  });
});

describe('sending the errors', () => {
  it.each<[Partial<ErrorReporting>, string]>([
    [{}, 'They stay here. Download them to send them yourself.'],
    [
      { mode: 'AUTOMATIC', lastDeliveryAt: at(16) },
      'Each new error, every 15 minutes, to errors.example.com. 2 wait, last sent at 08:45.',
    ],
    [
      { mode: 'AUTOMATIC', pending: 1, lastDeliveryAt: at(15) },
      'Each new error, every 15 minutes, to errors.example.com. 1 waits, last sent yesterday.',
    ],
    [
      { mode: 'AUTOMATIC', pending: 0 },
      'Each new error, every 15 minutes, to errors.example.com. None waits.',
    ],
  ])('says how it goes with %o', (overrides, text) => {
    expect(sendingWords(anErrorReporting(overrides), NOW)).toBe(text);
  });

  it('is locked by the operator, or without a place to send them to', () => {
    expect(sendingLocked(anErrorReporting())).toBe('');
    expect(sendingLocked(anErrorReporting({ setBy: 'OPERATOR' }))).toContain(
      'TINFIRM_ERROR_REPORTS.',
    );
    expect(sendingLocked(anErrorReporting({ destination: undefined }))).toContain(
      'TINFIRM_ERROR_REPORTS_DSN',
    );
  });
});
