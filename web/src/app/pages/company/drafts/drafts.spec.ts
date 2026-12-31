import type { Draft } from '../../../api/generated/models';
import { aDraft, anAccountDraft, aTriggerDraft } from '../../../testing/fixtures';
import {
  applicableDrafts,
  bodyToSend,
  draftedAgentOf,
  draftedBy,
  draftEditor,
  draftGroups,
  draftLink,
  lostDependencies,
  madeObjects,
  nextToReview,
  waitsFor,
} from './drafts';

const APPLIED = aDraft({ state: 'APPLIED', objectId: 'a9', decidedAt: '2026-12-16T11:00:00Z' });

/** A draft of an AI client of the person. */
const fromClient = (id: string, overrides: Partial<Draft> = {}) =>
  aDraft({
    id,
    source: 'CLIENT',
    clientName: 'Claude Code',
    conversationId: null,
    conversationTitle: null,
    ...overrides,
  });

describe('drafts', () => {
  it('groups them by who proposed them, what waits first', () => {
    const drafts = [
      { ...APPLIED, conversationId: 'conv0', conversationTitle: 'An old one' },
      fromClient('c2', { createdAt: '2026-12-17T09:05:00Z' }),
      fromClient('c1', { createdAt: '2026-12-17T09:00:00Z' }),
      fromClient('c0', { state: 'DISCARDED', decidedAt: '2026-12-17T09:30:00Z' }),
      aDraft({ id: 'd7', createdAt: '2026-12-17T08:00:00Z' }),
    ];
    const groups = draftGroups(drafts);
    expect(
      groups.map((g) => [g.name, g.waiting.map((d) => d.id), g.done.map((d) => d.id)]),
    ).toEqual([
      ['Setup assistant', ['d7'], []],
      ['Claude Code', ['c1', 'c2'], ['c0']],
      ['Setup assistant', [], ['d1']],
    ]);
    expect(groups[1]!.conversation).toBeNull();
    expect(groups[0]!.conversation).toEqual({ id: 'conv1', title: 'Release notes, please' });
    expect(draftedBy({ source: 'CLIENT', clientName: null })).toBe('An AI client');
  });

  it('groups the files the person imported, and opens the editor of what each changes', () => {
    const made = { source: 'IMPORT', conversationId: null, conversationTitle: null } as const;
    const one = aDraft({ ...made, id: 'i1', fileName: 'triager.agent.md' });
    const two = aDraft({ ...made, id: 'i2', kind: 'AGENT_DEFINITION', targetId: 'a-ba' });
    expect(draftGroups([one, two]).map((g) => [g.name, g.waiting.length])).toEqual([
      ['Your imports', 2],
    ]);
    expect(draftedBy(one)).toBe('Your import');
    expect(draftEditor('c1', two)).toEqual(['/c', 'c1', 'agents', 'a-ba', 'edit']);
    // A change is read and applied on its own.
    expect(applicableDrafts([one, two]).map((d) => d.id)).toEqual(['i1']);
  });

  it('goes on with the next one of the group, then with another group’s', () => {
    const [one, two, three] = ['c1', 'c2', 'c3'].map((id, i) =>
      fromClient(id, { createdAt: `2026-12-17T09:0${i}:00Z` }),
    );
    const other = aDraft({ id: 'd7' });
    expect(nextToReview(two!, [one!, two!, three!, other])?.id).toBe('c3');
    expect(nextToReview(three!, [one!, two!, three!, other])?.id).toBe('c1');
    expect(nextToReview(one!, [{ ...one!, state: 'APPLIED' }, other])?.id).toBe('d7');
    expect(nextToReview(one!, [{ ...one!, state: 'APPLIED' }])).toBeNull();
  });

  it('names the agent its draft made, at its first version, once it is applied', () => {
    const trigger = aTriggerDraft();
    expect(bodyToSend(trigger, [APPLIED, trigger])).toMatchObject({
      agentId: 'a9',
      agentVersion: 1,
    });
    const later = { ...trigger, body: { ...trigger.body, agentVersion: 3 } };
    expect(bodyToSend(later, [APPLIED, later])).toMatchObject({ agentId: 'a9', agentVersion: 1 });
    expect(() => bodyToSend(trigger, [aDraft(), trigger])).toThrow(
      'Apply “A release notes writer” first.',
    );
    expect(waitsFor(trigger, [aDraft(), trigger]).map((d) => d.id)).toEqual(['d1']);
    expect(waitsFor(trigger, [APPLIED, trigger])).toEqual([]);
    expect(draftedAgentOf(trigger, [APPLIED, trigger])?.id).toBe('d1');
    expect(draftedAgentOf(aDraft(), [aDraft()])).toBeNull();
  });

  it('cannot apply what needs a discarded draft, nor before an account it needs', () => {
    const trigger = aTriggerDraft();
    const discarded = aDraft({ state: 'DISCARDED' });
    expect(lostDependencies(trigger, [discarded, trigger])).toEqual(['A release notes writer']);
    expect(lostDependencies(trigger, [trigger])).toEqual(['d1']);
    expect(() => bodyToSend(trigger, [discarded, trigger])).toThrow(
      'It needs “A release notes writer”, which was discarded, so it cannot be applied.',
    );
    const account = anAccountDraft();
    const needsAccount = aDraft({ id: 'd4', dependsOn: ['d3'] });
    expect(() => bodyToSend(needsAccount, [account, needsAccount])).toThrow(
      'Apply “Connect your Jira” first.',
    );
  });

  it('applies all only of what makes something new and waits on nothing the person must do', () => {
    const change = aDraft({ id: 'd6', kind: 'AGENT_CHANGE', targetId: 'a-ba' });
    const account = anAccountDraft();
    const server = aDraft({ id: 'd4', kind: 'PERSONAL_SERVER', dependsOn: ['d3'] });
    const next = aDraft({ id: 'd5', dependsOn: ['d4'] });
    const ids = (drafts: Draft[]) => applicableDrafts(drafts).map((d) => d.id);
    expect(ids([aDraft(), aTriggerDraft(), change])).toEqual(['d1', 'd2']);
    expect(ids([aDraft({ state: 'DISCARDED' }), aTriggerDraft()])).toEqual([]);
    // Through a chain too; and once the account is recorded, what waited on it is applied.
    expect(ids([account, server, next])).toEqual([]);
    expect(ids([{ ...account, state: 'APPLIED', objectId: 'acc1' }, server, next])).toEqual([
      'd4',
      'd5',
    ]);
  });

  it('opens what a draft made or changes, and the editor that adjusts it first', () => {
    expect(draftEditor('c1', aDraft())).toEqual(['/c', 'c1', 'agents', 'new']);
    expect(draftEditor('c1', aTriggerDraft())).toEqual(['/c', 'c1', 'triggers', 'new']);
    const change = { ...aDraft(), kind: 'AGENT_SYSTEMS', targetId: 'a-ba' } as Draft;
    expect(draftEditor('c1', change)).toEqual(['/c', 'c1', 'agents', 'a-ba', 'edit']);
    expect(draftEditor('c1', { ...change, kind: 'TRIGGER_CHANGE', targetId: 't1' })).toEqual([
      '/c',
      'c1',
      'triggers',
      't1',
      'edit',
    ]);
    expect(draftEditor('c1', { ...change, targetId: null })).toBeNull();
    expect(draftEditor('c1', anAccountDraft())).toBeNull();
    expect(draftLink('c1', APPLIED)).toEqual(['/c', 'c1', 'agents', 'a9']);
    expect(draftLink('c1', aDraft())).toBeNull();
  });

  it('keeps what an Apply made for the page when the storage refuses it', () => {
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    try {
      madeObjects().set('d1', 'a9');
      expect(localStorage.getItem('tinfirm.setupDraftMade.d1')).toBeNull();
      expect(madeObjects().get('d1')).toBe('a9');
    } finally {
      refuse.mockRestore();
      madeObjects().delete('d1');
    }
    expect(madeObjects().get('d1')).toBeUndefined();
  });
});
