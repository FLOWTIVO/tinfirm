import type {
  Agent,
  AgentTest,
  AgentTestCase,
  AgentTestChange,
  AgentTestChangedPart,
  AgentTestMark,
  AgentTestState,
  AgentTestWrite,
} from '../../../api/generated/models';
import type { Tone } from '../../../shared/place/state-text';
import { plural } from '../../../shared/words';
import { pushText } from '../conversations/conversation-proposals';
import { type AgentDraft, changeOf } from './agent-draft';

/** The longest name and request of a test case the API takes. */
export const TEST_CASE_NAME_MAX = 100;
export const TEST_CASE_REQUEST_MAX = 32_000;

export const TEST_MARKS: readonly { readonly value: AgentTestMark; readonly label: string }[] = [
  { value: 'BETTER', label: 'Better' },
  { value: 'SAME', label: 'Same' },
  { value: 'WORSE', label: 'Worse' },
];

const MARK_STANDS: Record<AgentTestMark, { readonly text: string; readonly tone: Tone }> = {
  BETTER: { text: 'Better', tone: 'good' },
  SAME: { text: 'Same', tone: 'muted' },
  WORSE: { text: 'Worse', tone: 'fail' },
};

const PART_NAMES: Record<AgentTestChangedPart, string> = {
  INSTRUCTIONS: 'instructions',
  SYSTEMS: 'systems',
  REPOSITORIES: 'repositories',
  HOSTS: 'network hosts',
  SKILLS: 'skills',
};

/** "instructions and skills"; nothing for the agent as it was. */
export function partsText(parts: readonly AgentTestChangedPart[] | null | undefined): string {
  const names = (parts ?? []).map((p) => PART_NAMES[p] ?? p.toLowerCase());
  if (names.length < 2) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** What a test ran: "Version 4", or "Version 4 with other instructions and skills". */
export function testedText(
  version: number | null | undefined,
  changed: readonly AgentTestChangedPart[] | null | undefined,
): string {
  const parts = partsText(changed);
  return `Version ${version ?? '?'}${parts ? ` with other ${parts}` : ''}`;
}

/** The state of a test in a few words; whom it waits for when it waits. */
export function testStateText(t: Pick<AgentTest, 'state' | 'mine' | 'testerName'>): string {
  const labels: Record<AgentTestState, string> = {
    RUNNING: 'Running',
    WAITING: t.mine ? 'Waits for you' : `Waits for ${t.testerName ?? 'its tester'}`,
    DONE: 'Done',
    FAILED: 'Failed',
    CANCELLED: 'Cancelled',
  };
  return labels[t.state] ?? t.state;
}

/** How a case stands: its latest test's state, or how its tester judged it once it ended. */
export function caseStand(c: Pick<AgentTestCase, 'latestTest'>): {
  readonly text: string;
  readonly tone: Tone;
} {
  const t = c.latestTest;
  if (!t) return { text: 'Not run yet', tone: 'muted' };
  if (t.mark && testEnded(t.state)) return MARK_STANDS[t.mark];
  const tones: Partial<Record<AgentTestState, Tone>> = {
    RUNNING: 'agent',
    WAITING: t.mine ? 'human' : 'muted',
    FAILED: 'fail',
  };
  return { text: testStateText(t), tone: tones[t.state] ?? 'muted' };
}

/** Whether a test has the result a person compares and judges. */
export function testEnded(state: AgentTestState): boolean {
  return state !== 'RUNNING' && state !== 'WAITING';
}

/** "5, 1 is worse than before": an agent's test cases in one line, what waits for the reader first. */
export function testCasesText(cases: readonly Pick<AgentTestCase, 'latestTest'>[]): string {
  if (cases.length === 0) return 'None yet';
  const tests = cases.flatMap((c) => (c.latestTest ? [c.latestTest] : []));
  const waits = tests.filter((t) => t.state === 'WAITING' && t.mine).length;
  const worse = tests.filter((t) => t.mark === 'WORSE').length;
  if (waits > 0) return `${cases.length}, ${waits} ${waits === 1 ? 'waits' : 'wait'} for you`;
  if (worse > 0) return `${cases.length}, ${worse} ${worse === 1 ? 'is' : 'are'} worse than before`;
  return `${cases.length}`;
}

/** Where a case's words come from: "Written here", "From a conversation", "From the trigger Triage". */
export function caseSourceText(c: Pick<AgentTestCase, 'source' | 'triggerName'>): string {
  if (c.source === 'WRITTEN') return 'Written here';
  return c.triggerName ? `From the trigger ${c.triggerName}` : 'From a conversation';
}

/** "From the trigger Triage, about SHOP-241. Its 2 files are not part of a test": all of it. */
export function caseFactsText(
  c: Pick<AgentTestCase, 'source' | 'triggerName' | 'subject' | 'attachments'>,
): string {
  const source = caseSourceText(c) + (c.subject ? `, about ${c.subject.key}` : '');
  if (c.attachments === 0) return source;
  const files = c.attachments === 1 ? 'Its file is' : `Its ${plural(c.attachments, 'file')} are`;
  return `${source}. ${files} not part of a test`;
}

/** Whether Tinfirm itself makes this write from what the turn committed: a push, or its change request. */
const fromCommits = (w: AgentTestWrite) =>
  w.tool === 'push' || (w.tool === 'open_change_request' && 'commits' in (w.arguments ?? {}));

/** What a test's write would have done, or an earlier turn's write did, as its title. */
export function writeTitle(w: AgentTestWrite): string {
  if (fromCommits(w) && w.summary) return w.summary;
  if (w.tool === 'push') return 'Push';
  return `${w.tool} on ${w.systemName ?? 'a removed system'}`;
}

/** What would have been sent, for reading; nothing for a write that was made. */
export function writeContent(w: AgentTestWrite): string {
  const a = w.arguments ?? {};
  if (Object.keys(a).length === 0) return '';
  return fromCommits(w) ? pushText(a) : JSON.stringify(a, null, 2);
}

/**
 * The unsaved change of the editor as a test takes it: the parts that decide how a turn goes, each
 * as Save would send it. Null when none of them changed (its name, its description, whom it is
 * shared with and what the tester's own settings decide are not part of a test).
 */
export function testChangeOf(agent: Agent, draft: AgentDraft): AgentTestChange | null {
  const change = changeOf(agent, draft);
  const tested: AgentTestChange = {
    ...(change.about?.instructions === undefined
      ? {}
      : { instructions: change.about.instructions }),
    ...(change.skills ? { skills: change.skills.skills } : {}),
    ...(change.systems ? { systems: change.systems.systems } : {}),
    ...(change.repositories ? { repositories: change.repositories.repositories } : {}),
    ...(change.hosts ? { hosts: change.hosts.hosts } : {}),
  };
  return Object.keys(tested).length > 0 ? tested : null;
}

/** The parts of the agent a change touches. */
export function partsOf(change: AgentTestChange | null): AgentTestChangedPart[] {
  if (!change) return [];
  const parts: AgentTestChangedPart[] = [];
  if (change.instructions != null) parts.push('INSTRUCTIONS');
  if (change.systems) parts.push('SYSTEMS');
  if (change.repositories) parts.push('REPOSITORIES');
  if (change.hosts) parts.push('HOSTS');
  if (change.skills) parts.push('SKILLS');
  return parts;
}
