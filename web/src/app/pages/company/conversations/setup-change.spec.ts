import type { Draft } from '../../../api/generated/models';
import { anAgent, aTrigger, IDS } from '../../../testing/fixtures';
import { changeView, targetKey, targetStamp } from './setup-change';

function aChange(overrides: Partial<Draft> = {}): Draft {
  return {
    id: 'd6',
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

const NAMES = new Map([[IDS.slack, 'Slack']]);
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
          instructions: 'Run the tests first.\nRead the issue and the code, then write a brief.',
        },
      }),
      { agent: EDITABLE },
      NAMES,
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
      NAMES,
    )!;
    expect(view.blocked).toBe(
      'You may not edit Business analyst. Ask its owner, Bob Svoboda, to make this change.',
    );
    expect(view.moved).toBe(
      'Business analyst changed after this was drafted (version 3, now 4). This compares the change with it as it is now.',
    );
    expect(
      changeView(aChange({ body: { name: 'Business analyst' } }), { agent: EDITABLE }, NAMES)!
        .blocked,
    ).toBe('It would change nothing: Business analyst is already this way. Discard it.');
    expect(
      changeView(
        aChange({ body: { name: 'X' } }),
        { agent: { ...EDITABLE, builtIn: true } },
        NAMES,
      )!.blocked,
    ).toBe('The Setup assistant itself cannot be changed.');
    expect(changeView(aChange(), { error: 'The agent it changes is gone.' }, NAMES)!.blocked).toBe(
      'The agent it changes is gone.',
    );
    expect(changeView(aChange(), undefined, NAMES)).toBeNull();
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
      NAMES,
    )!;
    expect(view.rows).toEqual([
      {
        key: `tool:${IDS.github}:create_pull_request`,
        label: 'GitHub · Open a pull request',
        before: 'Needs your approval',
        after: 'Allowed',
      },
      {
        key: `tool:${IDS.github}:search_code`,
        label: 'GitHub · search_code',
        before: null,
        after: 'Needs your approval',
      },
      {
        key: `tool:${IDS.github}:get_file_contents`,
        label: 'GitHub · Read a file',
        before: 'Allowed',
        after: null,
      },
      {
        key: `system:${IDS.slack}`,
        label: 'Slack',
        before: null,
        after: 'Added, with every tool it serves: reads allowed, writes need your approval',
      },
      { key: `system:${IDS.jira}`, label: 'Jira', before: 'With 1 tool', after: null },
    ]);
    expect(view.widens).toEqual([
      'GitHub · Open a pull request: Allowed, where it needed your approval',
      'GitHub · search_code: Needs your approval (new)',
      'Slack (new)',
    ]);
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
      NAMES,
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
      NAMES,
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
      NAMES,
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
      NAMES,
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
    const view = changeView(draft, { trigger: aTrigger() }, NAMES)!;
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
        NAMES,
      )!.blocked,
    ).toBe(
      'You may not edit Prepare assigned issues. Ask its author, Alice Novak, or an admin to make this change.',
    );
    expect(
      changeView(draft, { trigger: aTrigger({ deletedAt: '2026-12-18T09:00:00Z' }) }, NAMES)!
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
