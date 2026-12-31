import type {
  AccessReview,
  Agent,
  AgentReadiness,
  AgentReadinessSystem,
  AgentSettings,
  AgentSummary,
  AgentTest,
  AgentTestCase,
  AgentWidening,
  MemoryNote,
  MemoryNotes,
} from '../../api/generated/models';
import { aGroupRef } from './members';
import { AT, IDS } from './ids';

/**
 * Tag `Agents`: the Business analyst, owned by Bob and shared with Analysts. It uses GitHub (one
 * tool that runs, one that asks) and Jira, the repository acme/shop read-only and acme/docs with
 * writes, and one network host.
 */

export function anAgentSummary(overrides: Partial<AgentSummary> = {}): AgentSummary {
  return {
    id: IDS.agent,
    name: 'Business analyst',
    handle: 'ba',
    description: 'Prepares tickets: reads the code and writes the brief.',
    runtimes: ['CLAUDE_CODE', 'CODEX'],
    status: 'ACTIVE',
    ownerPrincipalId: IDS.bob,
    ownerName: 'Bob Svoboda',
    version: 4,
    usableByMe: true,
    editableByMe: false,
    wideningPending: false,
    skillUpdates: 0,
    createdAt: AT.earlier,
    updatedAt: AT.earlier,
    ...overrides,
  };
}

export function anAgent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: IDS.agent,
    name: 'Business analyst',
    handle: 'ba',
    description: 'Prepares tickets: reads the code and writes the brief.',
    instructions: 'Read the issue and the code, then write a brief.',
    runtimes: ['CLAUDE_CODE', 'CODEX'],
    turnTimeLimitMinutes: null,
    defaultTurnTimeLimitMinutes: 60,
    securityLevel: 'STANDARD',
    status: 'ACTIVE',
    ownerPrincipalId: IDS.bob,
    ownerName: 'Bob Svoboda',
    version: 4,
    acceptedVersion: 4,
    usableByMe: true,
    editableByMe: false,
    wideningPending: false,
    widening: null,
    memoryAllowed: true,
    notificationsAllowed: false,
    systems: [
      {
        systemId: IDS.github,
        name: 'GitHub',
        handle: 'github',
        kind: 'GITHUB',
        securityLevel: 'STANDARD',
        tools: [
          {
            name: 'get_file_contents',
            title: 'Read a file',
            effect: 'READ',
            mode: 'ALLOW',
            chosenForEffect: 'READ',
            offered: true,
          },
          {
            name: 'create_pull_request',
            title: 'Open a pull request',
            effect: 'WRITE',
            mode: 'ASK',
            chosenForEffect: 'WRITE',
            offered: true,
          },
        ],
      },
      {
        systemId: IDS.jira,
        name: 'Jira',
        handle: 'jira',
        kind: 'JIRA_CLOUD',
        securityLevel: 'STANDARD',
        tools: [
          {
            name: 'add_comment',
            title: 'Comment on an issue',
            effect: 'WRITE',
            mode: 'ALLOW',
            chosenForEffect: 'WRITE',
            offered: true,
          },
        ],
      },
    ],
    repositories: [
      {
        repositoryId: IDS.shopRepo,
        systemId: IDS.github,
        name: 'acme/shop',
        url: 'https://github.com/acme/shop',
        access: 'READ',
      },
      {
        repositoryId: IDS.docsRepo,
        systemId: IDS.github,
        name: 'acme/docs',
        url: 'https://github.com/acme/docs',
        access: 'WRITE',
      },
    ],
    hosts: [{ host: 'registry.npmjs.org', addedAt: AT.earlier, addedBy: 'Bob Svoboda' }],
    shares: [aGroupRef()],
    memberShares: [],
    skills: [],
    createdAt: AT.earlier,
    updatedAt: AT.earlier,
    ...overrides,
  };
}

/**
 * What version 6 adds over the version 4 the person accepted: Jira, a tool that now runs without
 * asking, acme/docs with writes, and a network host.
 */
/**
 * The access review of {@link anAgent}: its two systems, one tool used, one never, one not lately,
 * a repository it only reads, one with writes it never pushed to, and a host (ADR-0128).
 */
export function anAccessReview(overrides: Partial<AccessReview> = {}): AccessReview {
  return {
    agentId: IDS.agent,
    version: 4,
    windowDays: 90,
    intervalDays: 90,
    lastReviewedAt: null,
    lastReviewedBy: null,
    lastReviewedByName: null,
    dueAt: '2027-01-03T08:00:00Z',
    due: false,
    items: [
      {
        kind: 'SYSTEM',
        systemId: IDS.github,
        usage: 'USED',
        recentUses: 42,
        lastUsedAt: AT.earlier,
      },
      {
        kind: 'SYSTEM',
        systemId: IDS.jira,
        usage: 'NEVER_USED',
        recentUses: 0,
        lastUsedAt: null,
      },
      {
        kind: 'TOOL',
        systemId: IDS.github,
        tool: 'get_file_contents',
        mode: 'ALLOW',
        usage: 'USED',
        recentUses: 42,
        lastUsedAt: AT.earlier,
      },
      {
        kind: 'TOOL',
        systemId: IDS.github,
        tool: 'create_pull_request',
        mode: 'ASK',
        usage: 'NOT_IN_90_DAYS',
        recentUses: 0,
        lastUsedAt: '2025-12-01T08:00:00Z',
      },
      {
        kind: 'TOOL',
        systemId: IDS.jira,
        tool: 'add_comment',
        mode: 'ALLOW',
        usage: 'NEVER_USED',
        recentUses: 0,
        lastUsedAt: null,
      },
      {
        kind: 'REPOSITORY',
        systemId: IDS.github,
        repositoryId: IDS.shopRepo,
        access: 'READ',
        usage: 'NOT_RECORDED',
        recentUses: null,
        lastUsedAt: null,
      },
      {
        kind: 'REPOSITORY',
        systemId: IDS.github,
        repositoryId: IDS.docsRepo,
        access: 'WRITE',
        usage: 'NOT_RECORDED',
        recentUses: 0,
        lastUsedAt: null,
      },
      { kind: 'HOST', host: 'registry.npmjs.org', usage: 'NOT_RECORDED' },
    ],
    triggers: [{ id: 't-triage', name: 'Triage new bugs', status: 'ACTIVE' }],
    hiddenTriggers: 2,
    ...overrides,
  };
}

export function aWidening(overrides: Partial<AgentWidening> = {}): AgentWidening {
  return {
    acceptedVersion: 4,
    currentVersion: 6,
    systems: [IDS.jira],
    tools: [
      { systemId: IDS.jira, tool: 'add_comment', mode: 'ALLOW', was: null },
      { systemId: IDS.github, tool: 'create_pull_request', mode: 'ALLOW', was: 'ASK' },
    ],
    repositories: [{ repositoryId: IDS.docsRepo, access: 'WRITE', was: 'READ' }],
    hosts: ['pypi.org'],
    ...overrides,
  };
}

export function anAgentSettings(overrides: Partial<AgentSettings> = {}): AgentSettings {
  return {
    agentId: IDS.agent,
    acceptedVersion: 4,
    currentVersion: 4,
    stored: false,
    runtime: 'CLAUDE_CODE',
    chosenRuntime: null,
    modelAccess: 'BUDGET',
    subscription: null,
    model: null,
    effort: 'DEFAULT',
    instructions: null,
    memory: false,
    autoRetry: false,
    defaultRepositoryIds: [],
    defaultProjects: [],
    systemsOff: [],
    toolModes: [],
    ownServers: [],
    skillsOff: [],
    widening: null,
    ...overrides,
  };
}

export function aReadinessSystem(
  overrides: Partial<AgentReadinessSystem> = {},
): AgentReadinessSystem {
  return {
    systemId: IDS.github,
    name: 'GitHub',
    kind: 'GITHUB',
    binding: 'OWN',
    access: 'WRITE',
    grantId: null,
    own: false,
    ...overrides,
  };
}

/** Alice's readiness: her own GitHub account, Jira to connect, her budget, a host can run it. */
export function aReadiness(overrides: Partial<AgentReadiness> = {}): AgentReadiness {
  return {
    settings: anAgentSettings(),
    systems: [
      aReadinessSystem(),
      aReadinessSystem({
        systemId: IDS.jira,
        name: 'Jira',
        kind: 'JIRA_CLOUD',
        binding: 'CONNECT',
        access: null,
      }),
    ],
    payer: { state: 'READY', modelAccess: 'BUDGET', models: [], reason: null, until: null },
    hosts: { runnable: true, eligible: 2, reason: null },
    securityLevel: 'STANDARD',
    ...overrides,
  };
}

/** A note the Business analyst keeps: about its owner in general, used a week ago. */
export function aMemoryNote(overrides: Partial<MemoryNote> = {}): MemoryNote {
  const number = overrides.number ?? 1;
  return {
    number,
    id: `m${number}`,
    state: 'ACTIVE',
    about: 'GENERAL',
    systemId: null,
    repositoryId: null,
    text: 'Alice wants one commit per pull request.',
    replaces: null,
    conversationId: null,
    createdAt: AT.earlier,
    updatedAt: AT.earlier,
    usedAt: AT.earlier,
    ...overrides,
  };
}

/** A memory in effect: a note about Alice, one about acme/shop and one about Jira. */
export function someMemoryNotes(overrides: Partial<MemoryNotes> = {}): MemoryNotes {
  const notes = overrides.notes ?? [
    aMemoryNote(),
    aMemoryNote({
      number: 2,
      about: 'REPOSITORY',
      repositoryId: IDS.shopRepo,
      text: 'The tests run with make test-fast.',
    }),
    aMemoryNote({
      number: 3,
      about: 'SYSTEM',
      systemId: IDS.jira,
      text: 'SHOP issues use the component field for the team.',
    }),
  ];
  return {
    inEffect: true,
    characters: notes
      .filter((n) => n.state === 'ACTIVE')
      .reduce((sum, n) => sum + n.text.length, 0),
    maxCharacters: 20000,
    compactedAt: null,
    ...overrides,
    notes,
  };
}

/** A test of a case, run by the reader on a change of the instructions, with its result. */
export function anAgentTest(overrides: Partial<AgentTest> = {}): AgentTest {
  return {
    id: 'test-1',
    batchId: 'batch-1',
    caseId: 'case-1',
    caseName: 'Guest checkout',
    state: 'DONE',
    version: 4,
    changed: ['INSTRUCTIONS'],
    mine: true,
    testerName: 'Alice Nováková',
    createdAt: AT.started,
    endedAt: AT.started,
    mark: null,
    markedAt: null,
    ...overrides,
  };
}

/** A case saved from the reader's conversation, never run. */
export function aTestCase(overrides: Partial<AgentTestCase> = {}): AgentTestCase {
  return {
    id: 'case-1',
    name: 'Guest checkout',
    source: 'CONVERSATION',
    request: 'Why does the checkout fail for guest users?',
    attachments: 0,
    conversationId: IDS.conversation,
    subject: null,
    triggerName: null,
    createdByName: 'Alice Nováková',
    createdAt: AT.started,
    latestTest: null,
    ...overrides,
  };
}
