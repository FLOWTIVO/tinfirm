import type { Draft } from '../../api/generated/models';
import { IDS } from './ids';

/** A new agent the Setup assistant proposes (ADR-0127), in the conversation `conv1`. */
export function aDraft(overrides: Partial<Draft> = {}): Draft {
  return {
    id: 'd1',
    source: 'ASSISTANT',
    clientName: null,
    conversationId: 'conv1',
    conversationTitle: 'Release notes, please',
    kind: 'AGENT',
    operation: 'createAgent',
    title: 'A release notes writer',
    note: 'Writes the notes from the merged pull requests.',
    body: { name: 'Notes', runtimes: ['CLAUDE_CODE'], instructions: 'Write the release notes.' },
    dependsOn: [],
    state: 'PROPOSED',
    createdAt: '2026-12-16T10:00:00Z',
    ...overrides,
  };
}

/** A schedule of the agent that {@link aDraft} makes: applied after it. */
export function aTriggerDraft(overrides: Partial<Draft> = {}): Draft {
  return aDraft({
    id: 'd2',
    kind: 'TRIGGER',
    operation: 'createTrigger',
    title: 'A monthly report',
    note: null,
    body: {
      name: 'Monthly',
      source: 'SCHEDULE',
      schedule: { cron: '0 9 1 * *', zone: 'Europe/Prague' },
      agentId: 'draft:d1',
      instruction: 'Write the monthly report.',
      accounts: [],
      payerPrincipalId: IDS.alice,
    },
    dependsOn: ['d1'],
    createdAt: '2026-12-16T10:01:00Z',
    ...overrides,
  });
}

/** An account the person connects on Accounts. */
export function anAccountDraft(overrides: Partial<Draft> = {}): Draft {
  return aDraft({
    id: 'd3',
    kind: 'CONNECT_ACCOUNT',
    operation: 'connectAccount',
    title: 'Connect your Jira',
    note: null,
    body: { systemId: IDS.jira },
    createdAt: '2026-12-16T10:02:00Z',
    ...overrides,
  });
}

/** A change of the seeded agent (ADR-0130): its instructions. */
export function aChangeDraft(overrides: Partial<Draft> = {}): Draft {
  return aDraft({
    id: 'd6',
    kind: 'AGENT_CHANGE',
    operation: 'updateAgent',
    title: 'Tell it to run the tests first',
    note: 'The run pushed before the tests ran.',
    body: {
      instructions: 'Run the tests first.\nRead the issue and the code, then write a brief.',
    },
    targetId: IDS.agent,
    targetVersion: 4,
    createdAt: '2026-12-16T10:03:00Z',
    ...overrides,
  });
}
