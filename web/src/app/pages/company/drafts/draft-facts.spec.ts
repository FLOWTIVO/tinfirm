import {
  aJiraSystem,
  aSystem,
  aSkillSummary,
  aSystemRepository,
  aSystemTool,
  aTriggerDraft,
  IDS,
} from '../../../testing/fixtures';
import { agentReach, agentRows, serverRows, triggerRows } from './draft-facts';
import { type DraftFacts, NO_FACTS } from './draft-reads';

const FACTS: DraftFacts = {
  systems: [aSystem(), aJiraSystem()],
  tools: new Map([
    [
      IDS.github,
      [
        aSystemTool({ name: 'get_file_contents', title: 'Read a file', effect: 'READ' }),
        aSystemTool({ name: 'create_pull_request', title: 'Open a pull request', effect: 'WRITE' }),
      ],
    ],
    [IDS.jira, null],
  ]),
  repositories: new Map([[IDS.shopRepo, aSystemRepository()]]),
  skills: new Map([[IDS.skill, aSkillSummary()]]),
  names: new Map([
    [IDS.shopRepo, 'acme/shop'],
    [IDS.jira, 'Jira'],
    [IDS.analysts, 'Analysts'],
  ]),
};

const lines = (body: Record<string, unknown>, facts = FACTS) =>
  agentReach(body, facts).map((row) => [
    row.name,
    ...row.lines.map((l) => [l.tone, l.label, ...l.items].join('|')),
  ]);

describe('what a draft says of what it makes', () => {
  it('tells the tools that run by themselves from those that ask, a write first of all', () => {
    expect(
      lines({
        systems: [
          {
            systemId: IDS.github,
            tools: [
              { name: 'get_file_contents', mode: 'ALLOW' },
              { name: 'create_pull_request', mode: 'ALLOW' },
              { name: 'merge', mode: 'ASK', twoApprovers: true },
            ],
          },
        ],
        repositories: [{ repositoryId: IDS.shopRepo, access: 'WRITE' }],
        hosts: [{ host: 'registry.npmjs.org' }],
      }),
    ).toEqual([
      [
        'GitHub',
        'free|Reads freely|Read a file',
        'warn|Writes without asking|Open a pull request',
        'ask|Asks two approvers|merge',
      ],
      ['acme/shop', expect.stringContaining('pushes')],
      ['registry.npmjs.org', expect.any(String)],
    ]);
  });

  it('says what it cannot say: tools not read, a system the person does not see, none', () => {
    expect(lines({ systems: [{ systemId: IDS.jira }] })).toEqual([
      ['Jira', 'note|Every tool it serves: reads run freely, writes ask you.'],
    ]);
    expect(lines({ systems: [{ systemId: 'hidden' }] })).toEqual([
      ['hidden', 'note|You do not see this system, so the agent cannot be made with it.'],
    ]);
    expect(lines({ systems: [{ systemId: IDS.github, tools: [] }] })).toEqual([
      ['GitHub', 'note|No tools: its repositories only.'],
    ]);
    expect(lines({})).toEqual([]);
  });

  it('says whom an agent is shared with, by name', () => {
    const shared = (body: Record<string, unknown>) =>
      agentRows(body, FACTS).find((r) => r.label === 'Shared')?.text;
    expect(shared({ shareGroupIds: [IDS.analysts] })).toBe('With you and Analysts');
    expect(shared({})).toBe('With you only');
  });

  it('names the skills it brings, and a level its turns are held to', () => {
    const rows = (body: Record<string, unknown>) =>
      Object.fromEntries(agentRows(body, FACTS).map((r) => [r.label, r.text]));
    expect(
      rows({
        skills: [{ skillId: IDS.skill, version: 2 }, { skillId: 'hidden' }],
        isolation: 'MACHINE',
      }),
    ).toMatchObject({
      Skills: 'write-jira-ticket, version 2\nA skill you do not see (hidden)',
      'Where its turns run': 'Machine',
    });
    expect(rows({ isolation: 'AUTOMATIC' })).not.toHaveProperty('Where its turns run');
  });

  it('says when a trigger fires, in words, and what it does then', () => {
    const rows = (body: Record<string, unknown>, facts = NO_FACTS) =>
      Object.fromEntries(triggerRows(body, facts, 'Analyst').map((r) => [r.label, r.text]));
    expect(rows(aTriggerDraft().body)).toEqual({
      Name: 'Monthly',
      Starts: 'Analyst',
      When: 'On a schedule',
      Schedule: 'On day 1 of each month at 09:00 (Europe/Prague)',
      Team: 'No team: you decide what it asks',
    });
    expect(
      rows(
        {
          source: 'TRACKER',
          systemId: IDS.jira,
          events: [{ event: 'CREATED' }],
          scope: 'SHOP',
          conditions: [{ types: ['Bug'] }],
          teamGroupId: IDS.analysts,
          shadow: true,
        },
        FACTS,
      ),
    ).toMatchObject({
      System: 'Jira',
      'Fires on': 'Created',
      Where: 'SHOP',
      'Only when': 'type is Bug',
      // What the server saves when the draft says nothing of results.
      Afterwards: 'Comments its result on the issue',
      Team: 'Analysts',
      'Shadow mode': 'On: its runs write nothing',
    });
  });

  it('says that a personal server needs no account, where the draft says so (ADR-0134)', () => {
    const server = { name: 'Docs', baseUrl: 'https://docs.example.com/mcp' };
    const labels = (body: Record<string, unknown>) => serverRows(body).map((row) => row.label);
    expect(labels(server)).toEqual(['Name', 'Address']);
    expect(labels({ ...server, accountsRequired: true })).toEqual(['Name', 'Address']);
    expect(labels({ ...server, accountsRequired: false })).toEqual(['Name', 'Address', 'Account']);
  });
});
