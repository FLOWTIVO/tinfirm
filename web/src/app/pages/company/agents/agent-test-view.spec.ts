import type { AgentTest, AgentTestWrite } from '../../../api/generated/models';
import { anAgent, anAgentTest, aTestCase, IDS } from '../../../testing/fixtures';
import { draftOf } from './agent-draft';
import {
  caseFactsText,
  caseSourceText,
  caseStand,
  partsOf,
  partsText,
  testChangeOf,
  testedText,
  testEnded,
  testStateText,
  writeContent,
  writeTitle,
} from './agent-test-view';

const aWrite = (overrides: Partial<AgentTestWrite> = {}): AgentTestWrite => ({
  tool: 'add_comment',
  systemName: 'Jira',
  target: null,
  summary: 'Comment on SHOP-241',
  arguments: { key: 'SHOP-241', body: 'Fixed.' },
  held: true,
  ...overrides,
});

describe('testChangeOf', () => {
  const agent = anAgent();

  it('is null for an agent left as it was, and for what no test can show', () => {
    const draft = draftOf(agent);
    expect(testChangeOf(agent, draft)).toBeNull();
    expect(
      testChangeOf(agent, { ...draft, name: 'Analyst', shareGroupIds: [], description: 'Other' }),
    ).toBeNull();
  });

  it('takes the parts Save would send, each as Save sends it', () => {
    const draft = draftOf(agent);
    const change = testChangeOf(agent, {
      ...draft,
      name: 'Analyst',
      instructions: 'Answer in German.',
      hosts: [],
    });
    expect(change).toEqual({ instructions: 'Answer in German.', hosts: [] });
    expect(partsOf(change)).toEqual(['INSTRUCTIONS', 'HOSTS']);
  });

  it('keeps cleared instructions as a change', () => {
    const change = testChangeOf(agent, { ...draftOf(agent), instructions: '' });
    expect(change).toEqual({ instructions: '' });
    expect(partsOf(change)).toEqual(['INSTRUCTIONS']);
  });
});

describe('the words of a test', () => {
  it('names the parts that changed and the version they changed', () => {
    expect(partsText([])).toBe('');
    expect(partsText(['SKILLS'])).toBe('skills');
    expect(partsText(['INSTRUCTIONS', 'HOSTS', 'SKILLS'])).toBe(
      'instructions, network hosts and skills',
    );
    expect(testedText(4, [])).toBe('Version 4');
    expect(testedText(4, ['INSTRUCTIONS'])).toBe('Version 4 with other instructions');
  });

  it('says whom a waiting test waits for, and which states are its end', () => {
    expect(testStateText(anAgentTest({ state: 'WAITING' }))).toBe('Waits for you');
    expect(
      testStateText(anAgentTest({ state: 'WAITING', mine: false, testerName: 'Bob Svoboda' })),
    ).toBe('Waits for Bob Svoboda');
    expect(testStateText(anAgentTest({ state: 'RUNNING' }))).toBe('Running');
    expect((['RUNNING', 'WAITING', 'DONE', 'FAILED', 'CANCELLED'] as const).map(testEnded)).toEqual(
      [false, false, true, true, true],
    );
  });

  it('says where a case’s words come from', () => {
    expect(caseSourceText(aTestCase())).toBe('From a conversation');
    expect(caseSourceText(aTestCase({ triggerName: 'Triage' }))).toBe('From the trigger Triage');
    expect(caseSourceText(aTestCase({ source: 'WRITTEN' }))).toBe('Written here');
  });

  it('names a write by its tool and system, and a push by what it held', () => {
    expect(writeTitle(aWrite())).toBe('add_comment on Jira');
    expect(writeTitle(aWrite({ systemName: null }))).toBe('add_comment on a removed system');
    expect(writeContent(aWrite())).toBe(
      JSON.stringify({ key: 'SHOP-241', body: 'Fixed.' }, null, 2),
    );
    expect(writeContent(aWrite({ held: false, arguments: null }))).toBe('');
    const push = aWrite({
      tool: 'push',
      systemName: 'GitHub',
      summary: 'Push 1 commit to `agent/x` in `acme/docs`',
      arguments: { branch: 'agent/x', commits: 1, headSha: '0123456789abcdef' },
    });
    expect(writeTitle(push)).toBe('Push 1 commit to `agent/x` in `acme/docs`');
    expect(writeContent(push)).toContain('Branch agent/x · 1 commit');
    // The tool of that name, called by the agent itself, is a tool call like any other.
    const opened = aWrite({
      tool: 'open_change_request',
      systemName: 'GitHub',
      arguments: { title: 'Fix', repository: IDS.docsRepo },
    });
    expect(writeTitle(opened)).toBe('open_change_request on GitHub');
    expect(writeContent(opened)).toContain('"title": "Fix"');
    expect(
      writeTitle({ ...push, tool: 'open_change_request', summary: 'Open a pull request' }),
    ).toBe('Open a pull request');
  });

  it('says how a case stands, in orange only where the reader answers', () => {
    const stand = (latestTest: AgentTest | null) => {
      const { text, tone } = caseStand({ latestTest });
      return `${tone}: ${text}`;
    };
    expect(stand(null)).toBe('muted: Not run yet');
    expect(stand(anAgentTest({ state: 'RUNNING' }))).toBe('agent: Running');
    expect(stand(anAgentTest({ state: 'WAITING' }))).toBe('human: Waits for you');
    expect(stand(anAgentTest({ state: 'WAITING', mine: false, testerName: 'Bob' }))).toBe(
      'muted: Waits for Bob',
    );
    expect(stand(anAgentTest({ state: 'FAILED' }))).toBe('fail: Failed');
    expect(stand(anAgentTest())).toBe('muted: Done');
    expect(stand(anAgentTest({ mark: 'WORSE' }))).toBe('fail: Worse');
    expect(stand(anAgentTest({ mark: 'BETTER' }))).toBe('good: Better');
  });

  it('says where a case is from, and what a test leaves out', () => {
    expect(caseFactsText(aTestCase({ source: 'WRITTEN' }))).toBe('Written here');
    expect(caseFactsText(aTestCase({ attachments: 1 }))).toBe(
      'From a conversation. Its file is not part of a test',
    );
  });
});
