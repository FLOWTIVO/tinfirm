import { factLabel, factRows, namesSystem } from './finding-facts';

const JIRA = '01a2d189-7680-75a4-a3a0-80a8bbafc36d';
const GONE = '4d2f8a10-0000-7c3a-9b4e-2f1a3c5d7e9f';
const name = (id: string) => (id === JIRA ? 'Jira' : null);

describe('a finding’s facts in words', () => {
  it.each<[string, string]>([
    ['deniedTools', 'Denied tools'],
    ['baseline_runs', 'Baseline runs'],
    ['p95', 'P95'],
    ['threshold', 'The rule’s limit'],
    ['firstAt', 'First'],
  ])('labels the fact %s', (key, label) => {
    expect(factLabel(key)).toBe(label);
  });

  it('shows a fact as text, a list as a list and an object by its fields', () => {
    expect(
      factRows(
        {
          calls: 1180,
          tools: ['a', 'b'],
          write: { systemId: JIRA, tool: 'post' },
          requests: [{ type: 'HOST', host: 'example.org' }],
          ok: true,
          none: null,
        },
        name,
      ),
    ).toEqual([
      { key: 'calls', label: 'Calls', value: '1,180' },
      { key: 'tools', label: 'Tools', items: ['a', 'b'] },
      { key: 'write', label: 'Write', items: ['System id: Jira', 'Tool: post'] },
      { key: 'requests', label: 'Requests', items: ['type: HOST, host: example.org'] },
      { key: 'ok', label: 'Ok', value: 'Yes' },
      { key: 'none', label: 'None', value: '—' },
    ]);
  });

  it.each<[string, object, string]>([
    [
      'a refused tool',
      { tool: 'delete_issue', systemId: JIRA, step: 'AGENT' },
      'delete_issue on Jira, not one of the agent’s tools',
    ],
    [
      'a suspicious call',
      { tool: 'comment', systemId: JIRA, calls: 2, flags: ['secret', 'model'] },
      'comment on Jira, 2 calls, flagged: secret, model',
    ],
    [
      'a system written to',
      { systemId: JIRA, tools: ['comment', 'move'], calls: 1, unconfirmedEffect: true },
      'comment, move on Jira, 1 call, nobody confirmed what it does',
    ],
    ['a system that is gone', { systemId: GONE, unconfirmedEffect: false }, 'system 4d2f8a10'],
  ])('says %s on one line', (_, item, text) => {
    expect(factRows({ tools: [item] }, name)[0].items).toEqual([text]);
  });

  it('says when by the reader’s clock, and names one system by its name', () => {
    const rows = factRows({ firstAt: '2026-12-01T09:29:00.123Z', subjectSystemId: JIRA }, name);
    expect(rows[0].value).toMatch(/2026/);
    expect(rows[0].value).not.toContain('T09');
    expect(rows[1]).toEqual({
      key: 'subjectSystemId',
      label: 'What it was about is on',
      value: 'Jira',
    });
  });

  it.each([
    [{ tools: [{ systemId: JIRA }] }, true],
    [{ subjectSystemId: JIRA }, true],
    [{ tools: ['systemId'] }, false],
    [undefined, false],
  ])('needs the systems’ names for %o: %s', (facts, needed) => {
    expect(namesSystem(facts as never)).toBe(needed);
  });
});
