import type { Draft } from '../../../api/generated/models';
import {
  anAgent,
  anAgentSkill,
  aSkillSummary,
  aSystem,
  aSystemRepository,
  aSystemTool,
  aTrigger,
  IDS,
} from '../../../testing/fixtures';
import { changeView, targetKey, targetStamp } from './draft-change';
import { type DraftFacts, NO_FACTS } from './draft-reads';

function aChange(overrides: Partial<Draft> = {}): Draft {
  return {
    id: 'd6',
    source: 'ASSISTANT',
    conversationId: 'conv1',
    kind: 'AGENT_CHANGE',
    operation: 'updateAgent',
    title: 'Tell it to run the tests first',
    note: 'The run failed because it pushed before the tests ran.',
    body: {},
    dependsOn: [],
    state: 'PROPOSED',
    createdAt: '2026-12-18T10:00:00Z',
    targetId: IDS.agent,
    targetVersion: 4,
    ...overrides,
  };
}

/** What the person sees of what the drafts name: Slack with its tools, and GitHub's search. */
const FACTS: DraftFacts = {
  ...NO_FACTS,
  systems: [aSystem({ id: IDS.slack, name: 'Slack', handle: 'slack', kind: 'SLACK' })],
  tools: new Map([
    [
      IDS.slack,
      [
        aSystemTool({ name: 'read_channel', title: 'Read a channel', effect: 'READ' }),
        aSystemTool({ name: 'post_message', title: 'Post a message', effect: 'WRITE' }),
      ],
    ],
    [IDS.github, [aSystemTool({ name: 'search_code', title: 'Search the code', effect: 'READ' })]],
  ]),
  names: new Map([[IDS.slack, 'Slack']]),
};
const EDITABLE = anAgent({ editableByMe: true });

describe('changeView', () => {
  it('compares a change of an agent with it as it is now, and says what it widens', () => {
    const view = changeView(
      aChange({
        body: {
          name: 'Analyst',
          description: 'Prepares tickets.',
          turnTimeLimitMinutes: 90,
          memoryAllowed: true,
          notificationsAllowed: true,
          instructions: 'Run the tests first.\nRead the issue and the code, then write a brief.',
        },
      }),
      { agent: EDITABLE },
      FACTS,
    )!;
    expect(view.targetName).toBe('Business analyst');
    expect(view.rows).toEqual([
      { key: 'name', label: 'Name', before: 'Business analyst', after: 'Analyst' },
      {
        key: 'description',
        label: 'Description',
        before: 'Prepares tickets: reads the code and writes the brief.',
        after: 'Prepares tickets.',
      },
      {
        key: 'turnTimeLimitMinutes',
        label: 'Time limit of a turn',
        before: 'The default (60 minutes)',
        after: '90 minutes',
      },
      {
        key: 'notificationsAllowed',
        label: 'Notifications',
        before: 'Not allowed',
        after: 'Allowed',
      },
    ]);
    expect(view.text).toEqual({
      label: 'Instructions',
      before: 'Read the issue and the code, then write a brief.',
      after: 'Run the tests first.\nRead the issue and the code, then write a brief.',
    });
    // It can act (a network host, a write allowed): new instructions widen it.
    expect(view.widens).toEqual(['Its instructions, changed']);
    expect(view.blocked).toBeNull();
    expect(view.moved).toBeNull();
  });

  it('says who may apply it when the person may not, and when the agent moved on', () => {
    const view = changeView(
      aChange({ body: { name: 'Analyst' }, targetVersion: 3 }),
      {
        agent: anAgent(),
      },
      FACTS,
    )!;
    expect(view.blocked).toBe(
      'You may not edit Business analyst. Ask its owner, Bob Svoboda, to make this change.',
    );
    expect(view.moved).toBe(
      'Business analyst changed after this was drafted (version 3, now 4). This compares the change with it as it is now.',
    );
    expect(
      changeView(aChange({ body: { name: 'Business analyst' } }), { agent: EDITABLE }, FACTS)!
        .blocked,
    ).toBe('It would change nothing: Business analyst is already this way. Discard it.');
    expect(
      changeView(
        aChange({ body: { name: 'X' } }),
        { agent: { ...EDITABLE, builtIn: true } },
        FACTS,
      )!.blocked,
    ).toBe('The Setup assistant itself cannot be changed.');
    expect(changeView(aChange(), { error: 'The agent it changes is gone.' }, FACTS)!.blocked).toBe(
      'The agent it changes is gone.',
    );
    expect(changeView(aChange(), undefined, FACTS)).toBeNull();
  });

  it('names the repositories that go with a code host the change removes', () => {
    const view = changeView(
      aChange({ kind: 'AGENT_SYSTEMS', operation: 'replaceAgentSystems', body: { systems: [] } }),
      { agent: EDITABLE },
      FACTS,
    )!;
    expect(view.rows).toContainEqual({
      key: `system:${IDS.github}`,
      label: 'GitHub',
      before: 'With 2 tools and acme/shop, acme/docs',
      after: null,
    });
  });

  it('lists the systems and tools a change adds, removes and sets otherwise', () => {
    const view = changeView(
      aChange({
        kind: 'AGENT_SYSTEMS',
        operation: 'replaceAgentSystems',
        body: {
          systems: [
            {
              systemId: IDS.github,
              tools: [
                { name: 'create_pull_request', mode: 'ALLOW', chosenForEffect: 'WRITE' },
                { name: 'search_code', mode: 'ASK' },
              ],
            },
            { systemId: IDS.slack },
          ],
        },
      }),
      { agent: EDITABLE },
      FACTS,
    )!;
    expect(view.rows).toEqual([
      {
        key: `tool:${IDS.github}:create_pull_request`,
        label: 'Tools of GitHub',
        item: 'Open a pull request',
        before: 'Needs your approval',
        after: 'Allowed',
      },
      {
        key: `tool:${IDS.github}:search_code`,
        label: 'Tools of GitHub',
        item: 'Search the code',
        before: null,
        after: 'Needs your approval',
      },
      {
        key: `tool:${IDS.github}:get_file_contents`,
        label: 'Tools of GitHub',
        item: 'Read a file',
        before: 'Allowed',
        after: null,
      },
      {
        key: `system:${IDS.slack}`,
        label: 'Slack',
        before: null,
        after: 'Allowed: Read a channel\nNeeds your approval: Post a message',
      },
      { key: `system:${IDS.jira}`, label: 'Jira', before: 'With 1 tool', after: null },
    ]);
    expect(view.widens).toEqual([
      'GitHub · Open a pull request: Allowed, where it needed your approval',
      'GitHub · Search the code: Needs your approval (new)',
      'Slack (new), with 2 tools: 1 allowed, 1 needs your approval',
    ]);
  });

  it('says what a system brings whose tools it could not read, or that brings none', () => {
    const rows = (systems: unknown[], facts: DraftFacts) =>
      changeView(aChange({ kind: 'AGENT_SYSTEMS', body: { systems } }), { agent: EDITABLE }, facts)!
        .rows.filter((r) => r.key === `system:${IDS.slack}`)
        .map((r) => [r.label, r.after]);
    const unread = { ...FACTS, tools: new Map([[IDS.slack, null]]) };
    expect(rows([{ systemId: IDS.slack }], unread)).toEqual([
      ['Slack', 'Every tool it serves: reads allowed, writes need your approval'],
    ]);
    expect(rows([{ systemId: IDS.slack, tools: [] }], FACTS)).toEqual([
      ['Slack', 'With no tools: its repositories only'],
    ]);
    // One the person does not see stays, by its id: the server refuses it at Apply.
    expect(
      rows([{ systemId: IDS.slack, tools: [{ name: 'post', mode: 'ALLOW' }] }], NO_FACTS),
    ).toEqual([[IDS.slack, 'Allowed: post']]);
  });

  it('keeps two approvers on a tool that stays asking, and says when a change turns them off', () => {
    const agent = anAgent({
      editableByMe: true,
      systems: [
        {
          ...anAgent().systems[0]!,
          tools: [{ ...anAgent().systems[0]!.tools[1]!, twoApprovers: true }],
        },
      ],
    });
    const kept = changeView(
      aChange({
        kind: 'AGENT_SYSTEMS',
        body: {
          systems: [
            { systemId: IDS.github, tools: [{ name: 'create_pull_request', mode: 'ASK' }] },
          ],
        },
      }),
      { agent },
      FACTS,
    )!;
    expect(kept.rows).toEqual([]);
    expect(kept.blocked).toBe(
      'It would change nothing: Business analyst is already this way. Discard it.',
    );
    const off = changeView(
      aChange({
        kind: 'AGENT_SYSTEMS',
        body: {
          systems: [
            {
              systemId: IDS.github,
              tools: [{ name: 'create_pull_request', mode: 'ASK', twoApprovers: false }],
            },
          ],
        },
      }),
      { agent },
      FACTS,
    )!;
    expect(off.rows.map((r) => [r.before, r.after])).toEqual([
      ['Needs two approvers', 'Needs your approval'],
    ]);
    expect(off.widens).toEqual([
      'GitHub · Open a pull request: Needs your approval, where it needed two approvers',
    ]);
  });

  it('lists the network hosts a change adds, with its reason, and removes', () => {
    const added = changeView(
      aChange({
        kind: 'AGENT_HOSTS',
        body: {
          hosts: [
            { host: 'registry.npmjs.org' },
            { host: 'API.Example.com:443', reason: 'Its API docs' },
          ],
        },
      }),
      { agent: EDITABLE },
      FACTS,
    )!;
    expect(added.rows).toEqual([
      {
        key: 'host:api.example.com',
        label: 'Network host',
        before: null,
        after: 'api.example.com: Its API docs',
      },
    ]);
    expect(added.widens).toEqual(['api.example.com']);
    const removed = changeView(
      aChange({ kind: 'AGENT_HOSTS', body: { hosts: [] } }),
      { agent: EDITABLE },
      FACTS,
    )!;
    expect(removed.rows).toEqual([
      {
        key: 'host:registry.npmjs.org',
        label: 'Network host',
        before: 'registry.npmjs.org',
        after: null,
      },
    ]);
    expect(removed.widens).toEqual([]);
  });

  describe('a file’s change of a whole agent (ADR-0139)', () => {
    const agent = anAgent({
      editableByMe: true,
      skills: [anAgentSkill(), anAgentSkill({ skillId: 'sk-old', name: 'ask-the-wiki' })],
    });
    const facts: DraftFacts = {
      ...FACTS,
      repositories: new Map([
        ['repo-web', aSystemRepository({ id: 'repo-web', name: 'acme/web' })],
      ]),
      skills: new Map([
        [IDS.otherSkill, aSkillSummary({ id: IDS.otherSkill, name: 'release-notes' })],
      ]),
    };
    const ofFile = (body: Record<string, unknown>) =>
      changeView(
        aChange({
          source: 'IMPORT',
          kind: 'AGENT_DEFINITION',
          operation: 'replaceAgentDefinition',
          body,
        }),
        { agent },
        facts,
      )!;
    const kept = agent.systems.map((s) => ({ systemId: s.systemId }));

    it('lists every part it changes, each as its own kind of draft lists it', () => {
      const view = ofFile({
        description: 'Prepares tickets.',
        instructions: 'Read the issue first.',
        systems: [...kept, { systemId: IDS.slack }],
        repositories: [
          { repositoryId: IDS.shopRepo, access: 'WRITE' },
          { repositoryId: IDS.docsRepo, access: 'READ' },
          { repositoryId: 'repo-web', access: 'READ' },
        ],
        hosts: [],
        skills: [{ skillId: IDS.skill, version: 3 }, { skillId: IDS.otherSkill }],
      });
      expect(view.rows.map((r) => [r.label, r.before, r.after])).toEqual([
        [
          'Description',
          'Prepares tickets: reads the code and writes the brief.',
          'Prepares tickets.',
        ],
        ['Slack', null, 'Allowed: Read a channel\nNeeds your approval: Post a message'],
        ['acme/shop', 'read-only', 'read and write'],
        ['acme/docs', 'read and write', 'read-only'],
        ['Repository', null, 'acme/web: read-only'],
        ['Network host', 'registry.npmjs.org', null],
        ['Skill write-jira-ticket', 'Version 2', 'Version 3'],
        ['Skill', null, 'release-notes, version 3'],
        ['Skill', 'ask-the-wiki', null],
      ]);
      expect(view.text?.after).toBe('Read the issue first.');
      expect(view.widens).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^Slack \(new\)/),
          'acme/shop: read and write, was read-only',
          'acme/web: read-only (new)',
          'Its instructions, changed',
          'Skill write-jira-ticket: version 3, was version 2',
        ]),
      );
    });

    it('leaves a part the file does not name as it is, and takes a host’s repositories along', () => {
      expect(ofFile({ systems: kept }).blocked).toMatch(/^It would change nothing/);
      const without = ofFile({
        systems: kept.filter((s) => s.systemId !== IDS.github),
        repositories: [],
      });
      expect(without.rows.map((r) => [r.label, r.before])).toEqual([
        ['GitHub', 'With 2 tools and acme/shop, acme/docs'],
      ]);
      expect(ofFile({ repositories: [] }).rows.map((r) => [r.label, r.before])).toEqual([
        ['Repository', 'acme/shop'],
        ['Repository', 'acme/docs'],
      ]);
    });
  });

  it('names the triggers that a change makes a trigger hear, and those it would no longer hear', () => {
    const change = (hears: Record<string, unknown>) =>
      aChange({
        kind: 'TRIGGER_CHANGE',
        operation: 'updateTrigger',
        targetId: 't1',
        targetVersion: null,
        body: { hears },
      });
    const facts = { ...FACTS, names: new Map([['t-review', 'Review changes']]) };
    const deaf = { trigger: aTrigger({ hears: { triggers: [], maxRounds: 3 } }) };
    expect(
      changeView(change({ triggerIds: ['t-review', 't-hidden'], maxRounds: 1 }), deaf, facts)!.rows,
    ).toEqual([
      {
        key: 'hears',
        label: 'Also hears',
        before: null,
        after: 'The agent of Review changes\nThe agent of t-hidden\nAsks a person after 1 round',
      },
    ]);
    const hearing = {
      trigger: aTrigger({ hears: { triggers: [{ triggerId: 't-review' }], maxRounds: 3 } }),
    };
    expect(changeView(change({ triggerIds: [] }), hearing, facts)!.rows).toEqual([
      {
        key: 'hears',
        label: 'Also hears',
        before: 'The agent of Review changes\nAsks a person after 3 rounds',
        after: null,
      },
    ]);
  });

  it('compares a change of a trigger with it as it is now', () => {
    const draft = aChange({
      kind: 'TRIGGER_CHANGE',
      operation: 'updateTrigger',
      targetId: 't1',
      targetVersion: null,
      body: {
        instruction: 'Prepare the issue, and run the tests before you comment.',
        maxFiringsPerHour: 10,
        scope: 'SHOP',
        clearTeam: true,
      },
    });
    const view = changeView(draft, { trigger: aTrigger() }, FACTS)!;
    expect(view.targetName).toBe('Prepare assigned issues');
    expect(view.rows).toEqual([
      { key: 'maxFiringsPerHour', label: 'Firings an hour, at most', before: '30', after: '10' },
      { key: 'teamGroupId', label: 'Team', before: 'Analysts', after: 'The author alone' },
    ]);
    expect(view.text).toEqual({
      label: 'Instruction',
      before: 'Prepare the issue: read it and the code, then write a brief as a comment.',
      after: 'Prepare the issue, and run the tests before you comment.',
    });
    expect(view.widens).toEqual([]);
    expect(view.blocked).toBeNull();
    expect(
      changeView(
        draft,
        { trigger: aTrigger({ rights: { ...aTrigger().rights, edits: false } }) },
        FACTS,
      )!.blocked,
    ).toBe(
      'You may not edit Prepare assigned issues. Ask its author, Alice Novak, or an admin to make this change.',
    );
    expect(
      changeView(draft, { trigger: aTrigger({ deletedAt: '2026-12-18T09:00:00Z' }) }, FACTS)!
        .blocked,
    ).toBe('Prepare assigned issues was deleted.');
  });

  it('reads a target by its kind and compares it by its version or its last change', () => {
    expect(targetKey(aChange())).toBe(`agent:${IDS.agent}`);
    expect(targetKey(aChange({ kind: 'TRIGGER_CHANGE', targetId: 't1' }))).toBe('trigger:t1');
    expect(targetKey(aChange({ kind: 'AGENT', targetId: null }))).toBeNull();
    expect(targetStamp({ agent: anAgent() })).toBe('v4');
    expect(targetStamp({ trigger: aTrigger() })).toBe(aTrigger().updatedAt);
    expect(targetStamp({ error: 'gone' })).toBeNull();
    expect(targetStamp(undefined)).toBeNull();
  });
});
