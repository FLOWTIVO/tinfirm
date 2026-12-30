import type { Draft } from '../../../api/generated/models';
import {
  aDraft,
  aJiraSystem,
  anAgentSettings,
  aSkillSummary,
  aSystem,
  aSystemRepository,
  aSystemTool,
  aTrigger,
  aTriggerDraft,
  IDS,
} from '../../../testing/fixtures';
import { EMPTY_DRAFT } from '../agents/agent-draft';
import { createRequest as agentRequest } from '../agents/agent-draft';
import { createRequest as triggerRequest, updateRequest } from '../triggers/trigger-draft';
import { agentPrefill, mergedTrigger, triggerPrefill } from './draft-prefill';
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
  ]),
  repositories: new Map([[IDS.shopRepo, aSystemRepository()]]),
  skills: new Map([[IDS.skill, aSkillSummary()]]),
  names: new Map(),
};

describe('the editors filled from a draft', () => {
  it('fills the agent editor so that its save sends what the draft would', () => {
    const body: Draft['body'] = {
      name: 'Notes',
      description: 'Writes the release notes.',
      instructions: 'Write the release notes.',
      runtimes: ['CODEX', 'CLAUDE_CODE'],
      turnTimeLimitMinutes: 30,
      memoryAllowed: false,
      notificationsAllowed: true,
      systems: [
        {
          systemId: IDS.github,
          tools: [
            { name: 'get_file_contents', mode: 'ALLOW' },
            { name: 'create_pull_request', mode: 'ASK', twoApprovers: true },
          ],
        },
      ],
      repositories: [{ repositoryId: IDS.shopRepo, access: 'WRITE' }],
      hosts: [{ host: 'registry.npmjs.org', reason: 'Its packages' }],
      skills: [{ skillId: IDS.skill, version: 2 }],
      shareGroupIds: [IDS.analysts],
    };
    const filled = agentPrefill(body, FACTS);
    expect(filled.systems[0]!.tools.map((t) => [t.title, t.effect, t.offered])).toEqual([
      ['Read a file', 'READ', true],
      ['Open a pull request', 'WRITE', true],
    ]);
    const sent = agentRequest(filled);
    expect(sent).toMatchObject(body);
  });

  it('keeps the editor’s own values where the draft says nothing, or nonsense', () => {
    const base = { ...EMPTY_DRAFT, runtimes: ['PI' as const] };
    const filled = agentPrefill(
      { name: 7, runtimes: [], systems: [{ systemId: 'hidden' }], repositories: 'all' } as never,
      FACTS,
      base,
    );
    expect(filled).toEqual(base);
    // A system named without tools brings every tool it serves, writes asking.
    const whole = agentPrefill({ systems: [{ systemId: IDS.github }] }, FACTS);
    expect(whole.systems[0]!.tools.map((t) => [t.name, t.mode])).toEqual([
      ['get_file_contents', 'ALLOW'],
      ['create_pull_request', 'ASK'],
    ]);
    expect(agentPrefill(aDraft().body, NO_FACTS).instructions).toBe('Write the release notes.');
  });

  it('fills the trigger editor, whose table then comes from the payer’s choice', () => {
    const body = {
      ...aTriggerDraft().body,
      agentId: IDS.agent,
      settings: { model: 'claude-sonnet' },
      maxFiringsPerHour: 5,
    };
    const filled = triggerPrefill(body);
    expect(filled).toMatchObject({
      name: 'Monthly',
      source: 'SCHEDULE',
      agentId: IDS.agent,
      agentVersion: null,
      choice: IDS.alice,
      payerPrincipalId: IDS.alice,
      maxFiringsPerHour: '5',
      schedule: { cron: '0 9 1 * *', zone: 'Europe/Prague' },
      settings: { model: 'claude-sonnet' },
    });
    // With accounts of its own, no choice replaces them.
    const accounts = [{ systemId: IDS.jira, accountId: 'acc1', holderPrincipalId: IDS.alice }];
    expect(triggerPrefill({ ...body, accounts })).toMatchObject({ choice: null, accounts });
  });

  it('writes a tracker trigger’s events, conditions and results as its request does', () => {
    const body: Draft['body'] = {
      name: 'Triage',
      source: 'TRACKER',
      systemId: IDS.jira,
      agentId: IDS.agent,
      agentVersion: 4,
      instruction: 'Read the bug.',
      events: [{ event: 'CREATED' }, { event: 'LABEL_ADDED', value: 'bug' }],
      scope: 'SHOP',
      conditions: [{ types: ['Bug', 'Defect'], notLabels: ['later'] }],
      repeat: 'EVERY_TIME',
      results: { comment: false, review: true, onSuccess: [], onFailure: [] },
      accounts: [{ systemId: IDS.jira, accountId: 'acc1', holderPrincipalId: IDS.alice }],
      payerPrincipalId: IDS.alice,
      shadow: true,
    };
    const sent = triggerRequest({ ...triggerPrefill(body, 'JIRA_CLOUD'), agentVersion: 4 });
    expect(sent).toMatchObject({
      name: 'Triage',
      source: 'TRACKER',
      systemId: IDS.jira,
      scope: 'SHOP',
      repeat: 'EVERY_TIME',
      results: { comment: false, review: true },
      shadow: true,
    });
    expect(sent.events?.map((e) => [e.event, e.value ?? null])).toEqual([
      ['CREATED', null],
      ['LABEL_ADDED', 'bug'],
    ]);
    expect(sent.conditions?.[0]).toMatchObject({ types: ['Bug', 'Defect'], notLabels: ['later'] });
  });

  it('puts the triggers it is to hear into the editor, with the names it knows', () => {
    const heard = { triggers: [{ triggerId: 't-review', name: 'Review' }], maxRounds: 4 };
    const saved = aTrigger({ hears: heard });
    expect(mergedTrigger({ scope: 'SHOP-2' }, saved, anAgentSettings()).hears).toEqual({
      triggers: [{ id: 't-review', name: 'Review' }],
      maxRounds: 4,
    });
    expect(
      mergedTrigger({ hears: { triggerIds: ['t-review', 't-new'] } }, saved, anAgentSettings())
        .hears,
    ).toEqual({
      triggers: [
        { id: 't-review', name: 'Review' },
        { id: 't-new', name: null },
      ],
      maxRounds: 4,
    });
    const created = triggerPrefill(
      { source: 'TRACKER', systemId: IDS.jira, hears: { triggerIds: ['t-new'], maxRounds: 2 } },
      'JIRA_CLOUD',
    );
    expect(triggerRequest({ ...created, agentVersion: 4 }).hears).toEqual({
      triggerIds: ['t-new'],
      maxRounds: 2,
    });
  });

  it('puts a change over the trigger as it is, and leaves the rest alone', () => {
    const saved = aTrigger();
    const before = mergedTrigger({}, saved, anAgentSettings());
    const after = mergedTrigger(
      { scope: 'SHOP-2', clearTeam: true, clearMaxFiringsPerHour: true },
      saved,
      anAgentSettings(),
    );
    expect(after).toEqual({ ...before, scope: 'SHOP-2', teamGroupId: null, maxFiringsPerHour: '' });
    expect(updateRequest(after)).toMatchObject({ scope: 'SHOP-2', clearTeam: true });
  });
});
