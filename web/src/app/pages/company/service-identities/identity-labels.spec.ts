import type { ServiceIdentitySystem } from '../../../api/generated/models';
import { aModelAccess, aServiceIdentity } from '../../../testing/fixtures';
import { actsInLine, budgetView, identityState, identityUsers } from './identity-labels';

const on = (systemName: string, more: Partial<ServiceIdentitySystem> = {}) => ({
  systemId: `sys-${systemName}`,
  systemName,
  bot: false,
  status: 'OK' as const,
  enabled: true,
  ...more,
});

describe('service account labels', () => {
  it.each`
    groups                                                         | users
    ${[]}                                                          | ${'Only the Owner'}
    ${null}                                                        | ${'Only the Owner'}
    ${[{ id: 'g1', name: 'Analysts' }]}                            | ${'Analysts'}
    ${[{ id: 'g1', name: 'Analysts' }, { id: 'g2', name: 'Ops' }]} | ${'Analysts and Ops'}
  `('is used by "$users"', ({ groups, users }) => {
    expect(identityUsers(aServiceIdentity({ userGroups: groups }))).toBe(users);
  });

  it.each`
    systems                                           | line
    ${null}                                           | ${'Acts in no system yet'}
    ${[]}                                             | ${'Acts in no system yet'}
    ${[on('GitHub'), on('Jira')]}                     | ${'Acts in GitHub and Jira'}
    ${[on('Slack', { bot: true })]}                   | ${'Borrows the bot of Slack'}
    ${[on('GitHub'), on('Slack', { bot: true })]}     | ${'Acts in GitHub, borrows the bot of Slack'}
    ${[on('GitHub', { enabled: false }), on('Jira')]} | ${'Acts in Jira'}
  `('says "$line"', ({ systems, line }) => {
    expect(actsInLine(systems)).toBe(line);
  });

  it.each`
    what                                | identity                                                                                          | standing       | word                   | text
    ${'works'}                          | ${{ actsIn: [on('GitHub')] }}                                                                     | ${'ACTIVE'}    | ${'Active'}            | ${''}
    ${'an account to sign in again'}    | ${{ actsIn: [on('Jira', { status: 'ERROR' }), on('GitHub', { status: 'RECONNECT' })] }}           | ${'NEEDS_YOU'} | ${'Sign in again'}     | ${'Its GitHub account'}
    ${'an account that does not work'}  | ${{ actsIn: [on('Jira', { status: 'ERROR' })] }}                                                  | ${'NEEDS_YOU'} | ${'Not working'}       | ${'Its Jira account'}
    ${'a bot to set again'}             | ${{ actsIn: [on('Slack', { bot: true, status: 'RECONNECT' })] }}                                  | ${'NEEDS_YOU'} | ${'Set the bot again'} | ${'The bot of Slack'}
    ${'an account that is off'}         | ${{ actsIn: [on('Jira', { status: 'ERROR', enabled: false })] }}                                  | ${'ACTIVE'}    | ${'Active'}            | ${''}
    ${'suspended, whatever it borrows'} | ${{ status: 'SUSPENDED', suspensionReason: 'A leak', actsIn: [on('Jira', { status: 'ERROR' })] }} | ${'SUSPENDED'} | ${'Suspended'}         | ${'A leak'}
  `('stands as $standing: $what', ({ identity, standing, word, text }) => {
    expect(identityState(aServiceIdentity(identity))).toMatchObject({ standing, word, text });
  });

  it('lays out a budget: spent of what, per what, and when it resets', () => {
    expect(budgetView(aModelAccess())).toEqual({
      configured: true,
      amount: '$11.80',
      of: 'of $50.00 per 30 days',
      spent: 11.8 / 50,
      resets: 'Resets 1 Nov',
    });
    // Its spend unknown: the budget alone, and no share to draw.
    expect(
      budgetView(aModelAccess({ budgetUsd: 200, spentUsd: null, budgetResetsAt: null })),
    ).toMatchObject({ amount: '$200.00', of: 'per 30 days', spent: null, resets: '' });
    // A budget of nothing has no share; beyond the budget the bar stays within its track.
    expect(budgetView(aModelAccess({ budgetUsd: 0, spentUsd: 3 })).spent).toBeNull();
    expect(budgetView(aModelAccess({ budgetUsd: 10, spentUsd: 12 })).spent).toBe(1);
    expect(budgetView(aModelAccess({ gatewayConfigured: false })).configured).toBe(false);
  });
});
