import { anAgent, anAgentSkill, IDS } from '../../../testing/fixtures';
import {
  changesOf,
  repositoriesText,
  systemText,
  toolChoiceOf,
  toolsText,
  versionAfter,
  wordsText,
} from './agent-changes';
import { type AgentDraft, changedSections, changeOf, draftOf, wideningOf } from './agent-draft';

const agent = anAgent({
  skills: [anAgentSkill({ name: 'write-jira-ticket', version: 2, latestVersion: 3 })],
});
const saved = draftOf(agent);
const names = new Map([['g-everyone', 'Everyone']]);

const confluence = {
  systemId: 'sys-confluence',
  name: 'Confluence',
  handle: 'confluence',
  kind: 'MCP' as const,
  tools: [
    {
      name: 'read_page',
      title: 'Read a page',
      mode: 'ALLOW' as const,
      effect: 'READ' as const,
      offered: true,
      chosenForEffect: null,
      picked: null,
    },
  ],
};

/** One tool of the saved agent's first system, GitHub, changed. */
const tool = (name: string, change: object): Partial<AgentDraft> => ({
  systems: saved.systems.map((s) => ({
    ...s,
    tools: s.tools.map((t) => (t.name === name ? { ...t, ...change } : t)),
  })),
});

/** What is changed, what it says, whether the agent does more, and how many versions it makes. */
const CHANGES: [string, Partial<AgentDraft>, string[], number][] = [
  [
    'who it is',
    { name: 'Analyst', handle: '', description: 'x' },
    ['who: Name: Analyst', 'who: Handle: made from its name', 'who: Description'],
    1,
  ],
  [
    'its instructions',
    { instructions: `${saved.instructions}\nAnswer in German.\nBe short.` },
    ['instructions: + Instructions, 2 lines'],
    1,
  ],
  [
    'a skill that moves',
    { skills: saved.skills.map((k) => ({ ...k, version: 3 })) },
    ['skills: + write-jira-ticket v3, it was v2'],
    1,
  ],
  ['a skill taken away', { skills: [] }, ['skills: write-jira-ticket removed'], 1],
  [
    'a new system',
    { systems: [...saved.systems, confluence] },
    ['reach: + Confluence, new: 1 tool'],
    1,
  ],
  [
    'a system taken away, its repositories with it',
    {
      systems: saved.systems.filter((s) => s.systemId !== IDS.github),
      repositories: [],
    },
    ['reach: GitHub removed'],
    1,
  ],
  [
    'two approvers on a tool',
    tool('create_pull_request', { twoApprovers: true }),
    ['reach: GitHub · Open a pull request: Two approvers, it asked before'],
    1,
  ],
  [
    'a tool it may call without asking',
    tool('create_pull_request', { mode: 'ALLOW', picked: 'WRITE' }),
    ['reach: + GitHub · Open a pull request: Allowed, it asked before'],
    1,
  ],
  [
    'a repository taken away',
    { repositories: saved.repositories.slice(1) },
    ['reach: acme/shop removed'],
    1,
  ],
  [
    'a host and why it needs another',
    {
      hosts: [
        ...saved.hosts.map((h) => ({ ...h, reason: 'Packages' })),
        { host: 'PyPI.org', reason: null },
      ],
    },
    ['reach: registry.npmjs.org: why it needs it', 'reach: + pypi.org, new'],
    1,
  ],
  // The reason alone is no version, and neither is the sharing.
  [
    'only why it needs a host',
    { hosts: saved.hosts.map((h) => ({ ...h, reason: 'Packages' })) },
    ['reach: registry.npmjs.org: why it needs it'],
    0,
  ],
  [
    'whom it is shared with',
    { shareGroupIds: ['g-everyone'] },
    ['sharing: Shared with Everyone', 'sharing: No longer shared with Analysts'],
    0,
  ],
  [
    'how it runs',
    {
      runtimes: ['CODEX', 'CLAUDE_CODE'],
      turnTimeLimitMinutes: '90',
      isolation: 'MACHINE',
      memoryAllowed: false,
      notificationsAllowed: true,
    },
    [
      'runs: Runtimes: Codex, then Claude Code',
      'runs: Time limit of a turn: 90 minutes',
      'runs: Isolation: machine',
      'runs: Memory: off for all',
      'runs: Notifications: allowed',
    ],
    1,
  ],
  [
    'parts that each make a version',
    { name: 'Analyst', skills: [], hosts: [] },
    [
      'who: Name: Analyst',
      'skills: write-jira-ticket removed',
      'reach: registry.npmjs.org removed',
    ],
    3,
  ],
];

describe('changesOf: what a save changes, in words', () => {
  it.each(CHANGES)('says %s', (_, change, texts, versions) => {
    const draft = { ...saved, ...change };
    const items = changesOf(agent, draft, names);
    expect(items.map((i) => `${i.section}: ${i.more ? '+ ' : ''}${i.text}`)).toEqual(texts);
    expect(versionAfter(agent, draft)).toBe(agent.version + versions);
    // Whatever is sent is said, and what people accept first is marked.
    expect(changedSections(changeOf(agent, draft)).length).toBeGreaterThan(0);
    expect(items.filter((i) => i.more).map((i) => i.key)).toEqual(
      wideningOf(agent, draft).map((i) => i.key),
    );
  });

  it('says nothing of the saved agent, whose version stays', () => {
    expect(changesOf(agent, saved)).toEqual([]);
    expect(versionAfter(agent, saved)).toBe(agent.version);
  });

  it('says that a tool it may call was chosen again, where only that is sent', () => {
    const grown = anAgent();
    grown.systems[0].tools[0] = {
      ...grown.systems[0].tools[0],
      effect: 'WRITE',
      chosenForEffect: 'READ',
    };
    const before = draftOf(grown);
    expect(toolChoiceOf(before.systems[0].tools[0])).toBe('ASK');
    const again: AgentDraft = {
      ...before,
      systems: before.systems.map((s) => ({
        ...s,
        tools: s.tools.map((t) =>
          t.name === 'get_file_contents' ? { ...t, mode: 'ASK', picked: 'WRITE' } : t,
        ),
      })),
    };
    expect(changedSections(changeOf(grown, again))).toEqual(['systems']);
    expect(changesOf(grown, again).map((i) => i.text)).toEqual(['Its tools, chosen again']);
  });
});

describe('how a part of an agent stands, in a few words', () => {
  it('counts the tools by what they do', () => {
    expect(toolsText(saved.systems[0])).toBe('2 tools, one asks first');
    expect(toolsText({ kind: 'MCP', tools: [] })).toBe('no tools');
  });

  it('names the one repository, and counts several', () => {
    expect(repositoriesText(saved, IDS.github)).toBe('2 repositories');
    expect(
      repositoriesText({ ...saved, repositories: saved.repositories.slice(0, 1) }, IDS.github),
    ).toBe('acme/shop, read-only');
  });

  it('says the kind of a system whose name does not', () => {
    expect(systemText(saved, confluence)).toBe('MCP server · 1 tool');
    expect(systemText({ ...saved, repositories: [] }, saved.systems[0])).toBe(
      '2 tools, one asks first · no repository',
    );
  });

  it('counts words', () => {
    expect(wordsText(' ')).toBe('None yet');
    expect(wordsText('You\nturn  ideas.')).toBe('3 words');
  });
});
