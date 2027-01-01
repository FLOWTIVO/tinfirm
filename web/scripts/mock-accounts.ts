import type { MyAccount } from '../src/app/api/generated/models';
import {
  aChatAccount,
  aGrantChoice,
  aMyAccount,
  anAccount,
  aSystemRef,
} from '../src/app/testing/fixtures';

/** The time the given days before now, as the API writes it. */
function ago(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

/** One of the reader's systems in each way a conversation of theirs may act there. */
export const MY_ACCOUNTS: readonly MyAccount[] = [
  aMyAccount({
    account: anAccount({
      login: 'alice-acme',
      status: 'RECONNECT',
      connectedAt: ago(40),
      lastUsedAt: ago(1),
      lastError: 'GitHub answered 401: Bad credentials',
    }),
    binding: 'RECONNECT_YOURS',
  }),
  aMyAccount({
    system: aSystemRef({ id: 'sys-jira', name: 'Jira', handle: 'jira', kind: 'JIRA_CLOUD' }),
    account: anAccount({
      id: 'acc-alice-jira',
      systemId: 'sys-jira',
      login: 'alice@acme.test',
      connectedAt: ago(42),
      lastUsedAt: ago(0.004),
    }),
  }),
  aMyAccount({
    system: aSystemRef({ id: 'sys-docs', name: 'Docs', handle: 'docs', kind: 'MCP' }),
    account: null,
    binding: 'GRANTED',
    grants: [aGrantChoice()],
    oauthAvailable: false,
  }),
  aMyAccount({
    system: aSystemRef({ id: 'sys-grafana', name: 'Grafana', handle: 'grafana', kind: 'MCP' }),
    account: null,
    binding: 'CHOOSE',
    grants: [
      aGrantChoice(),
      aGrantChoice({
        grantId: 'grant-support',
        groupId: 'group-support',
        groupName: 'Support',
        credentialName: 'on-call',
        access: 'WRITE',
      }),
    ],
    oauthAvailable: false,
  }),
  aMyAccount({
    system: aSystemRef({ id: 'sys-infra', name: 'Infra Git', handle: 'infra_git', kind: 'GIT' }),
    account: null,
    binding: 'CONNECT',
    oauthAvailable: false,
  }),
  aMyAccount({
    system: aSystemRef({
      id: 'sys-status',
      name: 'Status page',
      handle: 'status_page',
      kind: 'MCP',
    }),
    account: null,
    binding: 'NOT_NEEDED',
    oauthAvailable: false,
  }),
  aChatAccount(true, {
    oauthAvailable: true,
    account: anAccount({
      id: 'acc-alice-slack',
      systemId: 'sys-slack',
      kind: 'LINK',
      login: 'Alice Novak in Acme',
      connectedAt: ago(33),
      lastUsedAt: ago(1),
    }),
  }),
  aMyAccount({
    system: aSystemRef({
      id: 'sys-notes',
      name: 'My notes',
      handle: 'my_notes',
      kind: 'MCP',
      personal: true,
    }),
    account: anAccount({
      id: 'acc-alice-notes',
      systemId: 'sys-notes',
      kind: 'TOKEN',
      login: null,
      connectedAt: ago(12),
    }),
    oauthAvailable: false,
  }),
];
