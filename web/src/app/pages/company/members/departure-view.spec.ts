import type { DeparturePreview } from '../../../api/generated/models';
import { aDeparture } from '../../../testing/fixtures';
import { needsPhrase, openItems, removalPoints } from './departure-view';

const NOTHING: DeparturePreview = {
  principalId: 'p-dave',
  userId: 'u-dave',
  accountsRemoved: 0,
  agentsPassing: 0,
  conversationsEnding: 0,
  groupsLeft: 0,
  runnerHostsRemoved: 0,
  triggersPausing: 0,
};

describe('who left', () => {
  it('counts what still needs someone: triggers, groups without a member, credentials', () => {
    expect(openItems(aDeparture())).toBe(2);
    expect(openItems(aDeparture({ triggers: [], connectedCredentials: [] }))).toBe(0);
    expect(needsPhrase(3)).toBe('3 things need someone');
    expect(needsPhrase(1)).toBe('1 thing needs someone');
    expect(needsPhrase(0)).toBe('Nothing needs anyone');
  });

  it.each<[string, Partial<DeparturePreview>, string[]]>([
    ['nothing', {}, []],
    [
      'one of each',
      {
        triggersPausing: 1,
        agentsPassing: 1,
        accountsRemoved: 1,
        groupsLeft: 1,
        runnerHostsRemoved: 1,
        conversationsEnding: 1,
      },
      [
        '1 trigger pauses until someone takes it over',
        '1 agent passes to the admins',
        '1 account of theirs is removed, and they leave 1 group',
        '1 runner host of theirs is removed',
        '1 open conversation of theirs ends. It stays until retention removes it',
      ],
    ],
    [
      'more',
      { triggersPausing: 2, agentsPassing: 3, groupsLeft: 2, conversationsEnding: 4 },
      [
        '2 triggers pause until someone takes them over',
        '3 agents pass to the admins',
        'They leave 2 groups',
        '4 open conversations of theirs end. They stay until retention removes them',
      ],
    ],
  ])('says what removing a member does: %s', (_, preview, lines) => {
    expect(removalPoints({ ...NOTHING, ...preview }).map((point) => point.text)).toEqual(lines);
  });
});
