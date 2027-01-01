import type { GroupUsage } from '../../../api/generated/models';
import { aGrant, aGroupUsage } from '../../../testing/fixtures';
import { usageCount, usageSummary } from './group-usage';

const NOTHING: GroupUsage = { agents: [], grants: [], serviceIdentities: [] };

const MORE: GroupUsage = aGroupUsage({
  agents: [
    { id: 'a-1', name: 'Analyst' },
    { id: 'a-2', name: 'Reviewer' },
  ],
  grants: [aGrant(), aGrant({ id: 'grant-jira', systemName: 'Jira', access: 'WRITE' })],
});

describe('what a group may use', () => {
  it.each<[string, GroupUsage, string, number]>([
    ['two agents and two credentials', MORE, '2 agents, 2 credentials, 1 service account', 5],
    ['one of each', aGroupUsage(), '1 agent, 1 credential, 1 service account', 3],
    ['a new group', NOTHING, 'Shares nothing yet', 0],
  ])('sums up %s', (_, usage, summary, count) => {
    expect(usageSummary(usage)).toBe(summary);
    expect(usageCount(usage)).toBe(count);
  });
});
