import {
  clockBetween,
  lastLines,
  placesOf,
  runStages,
  runSteps,
  shortDuration,
} from './run-step-words';
import { TranscriptBuilder } from './transcript-model';
import { runEvents, toolCall } from '../../../testing/fixtures';

const itemsOf = (...events: ReturnType<typeof toolCall>[]) => {
  const builder = new TranscriptBuilder();
  builder.apply(runEvents(...events));
  return builder.snapshot();
};

describe('the words of a run’s steps', () => {
  it.each([
    [0, '0:00'],
    [12_400, '0:12'],
    [65_000, '1:05'],
    [3_725_000, '1:02:05'],
    [-5_000, '0:00'],
  ])('says %i ms after the start as %s', (ms, text) => {
    expect(clockBetween(1_000, 1_000 + ms)).toBe(text);
  });

  it.each([
    [42_000, '42 s'],
    [185_000, '3 min'],
    [3_900_000, '1 h 5 min'],
    [Number.NaN, null],
  ])('says %i ms in short as %s', (ms, text) => {
    expect(shortDuration(ms)).toBe(text);
  });

  it('takes the last lines of an output that say something', () => {
    expect(lastLines('a\n\nb  \n c\n\n', 2)).toBe('b\n c');
    expect(lastLines('\n \n', 1)).toBeNull();
    expect(lastLines(null, 1)).toBeNull();
  });

  it('parts the stages of a run by the phases of its runner', () => {
    expect(runStages(null)).toEqual([]);
    expect(runStages('cancelling')).toEqual([]);
    expect(runStages('starting').map((s) => s.state)).toEqual(['current', 'todo', 'todo']);
    expect(runStages('pushing').map((s) => s.state)).toEqual(['done', 'done', 'current']);
  });

  it('makes one step of calls of one kind, and none of a phase that says nothing', () => {
    const steps = runSteps(
      itemsOf(
        ['STATUS', { phase: 'running' }],
        toolCall('a', 'Read a.ts', 'read'),
        toolCall('b', 'Read b.ts', 'read'),
        toolCall('c', 'npm test'),
        ['STATUS', { phase: 'pushing', message: 'The branch is new' }],
      ),
    );
    expect(steps.map((s) => (s.kind === 'activity' ? s.items.length : s.kind))).toEqual([
      2,
      1,
      'status',
    ]);
  });

  it('names the first places some calls worked on', () => {
    const tools = (n: number) =>
      itemsOf(
        ...Array.from({ length: n }, (_, i) => toolCall(`${i}`, `Read ${i}.ts`, 'read')),
      ).filter((i) => i.kind === 'tool');
    expect(placesOf(tools(2))).toBe('0.ts and 1.ts');
    expect(placesOf(tools(9))).toBe('0.ts, 1.ts and 7 more');
  });
});
