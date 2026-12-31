/**
 * A minimal Linear for the e2e runs (ADR-0137), in the spirit of the server's `FakeLinear`
 * (server/src/test/java/.../support/FakeLinear.java): Linear's GraphQL API at `/graphql` on the stubs' port, where the
 * server looks for it when a Linear system's URL is `<stubs>/<workspace>` in place of `https://linear.app/<workspace>`.
 *
 * - **Workspaces by API key.** `lin_api_e2e_<TAG>_<name>` is the key of the member `<name>` of the workspace
 *   `e2e-<tag>`, so two tests never share one; any other credential is refused as Linear refuses it.
 * - **Issues.** A workspace has the team ENG, its statuses and labels, and the issues ENG-1 to ENG-3 from the start.
 *   A spec puts and reads issues through the control API, and Tinfirm comments, moves and labels them.
 *
 * It is no GraphQL engine: a document is known by its name, the filters Tinfirm writes are applied, and an answer has
 * every field the object has. TEST FIXTURE ONLY: the keys are test values.
 */
import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { type Request, sendJson } from './http-util.ts';

type Node = Record<string, unknown>;

interface User extends Node {
  id: string;
  name: string;
  displayName: string;
}

/** An issue a spec puts in a workspace: every field it leaves out keeps what the issue has. */
export interface LinearIssueInput {
  key: string;
  title?: string;
  description?: string;
  /** Todo, In Progress, In Review, Done or Canceled. */
  status?: string;
  /** Names of the workspace's labels: bug, ai-task or ready. */
  labels?: string[];
  /** The display name of a member, or null for none. */
  assignee?: string | null;
}

/** An issue as a spec reads it. */
export interface LinearIssueState {
  key: string;
  title: string;
  status: string;
  labels: string[];
  assignee: string | null;
  comments: { author: string; body: string }[];
  /** Whether a poll has read it: from then on a change of its status is one that happened to it. */
  polled: boolean;
}

const STATES = [
  ['Todo', 'unstarted'],
  ['In Progress', 'started'],
  ['In Review', 'started'],
  ['Done', 'completed'],
  ['Canceled', 'canceled'],
].map(([name, type], position) => ({ id: randomUUID(), name, type, position }));

const LABELS = ['bug', 'ai-task', 'ready'].map((name) => ({
  id: randomUUID(),
  name,
  isGroup: false,
  team: null,
}));

const DEFAULT_TIME = '2026-10-01T10:00:00.000Z';

function nodes(list: unknown[]): { nodes: unknown[] } {
  return { nodes: list };
}

function listOf(connection: unknown): Node[] {
  return ((connection as { nodes?: Node[] } | undefined)?.nodes ?? []) as Node[];
}

/** Whether an object fits a filter: every field of it, each a comparison or a filter of a related object. */
function matches(value: unknown, filter: unknown, me: User): boolean {
  return Object.entries((filter ?? {}) as Node).every(([key, asked]) => {
    const text = String(value ?? '').toLowerCase();
    switch (key) {
      case 'and':
        return (asked as unknown[]).every((clause) => matches(value, clause, me));
      case 'or':
        return (asked as unknown[]).some((clause) => matches(value, clause, me));
      case 'null':
        return (value === null || value === undefined) === asked;
      case 'eq':
        return value === asked;
      case 'eqIgnoreCase':
        return value !== null && text === String(asked).toLowerCase();
      case 'containsIgnoreCase':
        return text.includes(String(asked).toLowerCase());
      case 'in':
        return (asked as unknown[]).includes(value);
      case 'nin':
        return !(asked as unknown[]).includes(value);
      case 'gte':
        return Date.parse(String(value)) >= Date.parse(String(asked));
      case 'isMe':
        return ((value as User | null)?.id === me.id) === (asked as { eq: boolean }).eq;
      case 'some':
        return listOf(value).some((one) => matches(one, asked, me));
      default:
        return matches((value as Node | null | undefined)?.[key], asked, me);
    }
  });
}

/** Newest first with `first`, oldest first with `last`, as Linear's `orderBy` has it. */
function page(found: Node[], variables: Node, order: 'createdAt' | 'updatedAt'): Node {
  const last = variables['last'] !== undefined;
  const size = Number(variables['comments'] ?? variables['last'] ?? variables['first']);
  const oldest = found.toSorted((a, b) => String(a[order]).localeCompare(String(b[order])));
  const sorted = last ? oldest : oldest.toReversed();
  return {
    nodes: sorted.slice(0, size),
    pageInfo: { hasNextPage: !last && sorted.length > size },
  };
}

class Workspace {
  private readonly team = { id: randomUUID(), key: 'ENG', states: nodes(STATES), parent: null };
  private readonly users = new Map<string, User>();
  private readonly issues: Node[] = [];
  private readonly comments: Node[] = [];
  private readonly polled = new Set<unknown>();
  private readonly urlKey: string;

  constructor(urlKey: string) {
    this.urlKey = urlKey;
    for (const number of [1, 2, 3]) this.create(`ENG-${number}`, DEFAULT_TIME);
  }

  user(displayName: string): User {
    const known = this.users.get(displayName);
    if (known) return known;
    const user = { id: randomUUID(), displayName, name: displayName };
    this.users.set(displayName, user);
    return user;
  }

  private create(key: string, at: string): Node {
    const issue: Node = {
      id: randomUUID(),
      identifier: key,
      url: `https://linear.app/${this.urlKey}/issue/${key}`,
      title: `Issue ${key} of the e2e Linear`,
      description: 'What to do.',
      team: this.team,
      state: STATES[0],
      assignee: null,
      labels: nodes([]),
      createdAt: at,
      updatedAt: at,
    };
    this.issues.push(issue);
    return issue;
  }

  private byKey(key: unknown): Node | undefined {
    return this.issues.find((issue) => issue['id'] === key || issue['identifier'] === key);
  }

  put(input: LinearIssueInput): LinearIssueState {
    const now = new Date().toISOString();
    const issue = this.byKey(input.key) ?? this.create(input.key, now);
    if (input.title !== undefined) issue['title'] = input.title;
    if (input.description !== undefined) issue['description'] = input.description;
    if (input.status !== undefined) {
      issue['state'] = STATES.find((state) => state.name === input.status);
    }
    if (input.labels) {
      issue['labels'] = nodes(LABELS.filter((label) => input.labels!.includes(label.name)));
    }
    if (input.assignee !== undefined) {
      issue['assignee'] = input.assignee === null ? null : this.user(input.assignee);
    }
    issue['updatedAt'] = now;
    return this.read(input.key)!;
  }

  read(key: string): LinearIssueState | null {
    const issue = this.byKey(key);
    if (!issue) return null;
    return {
      key,
      title: String(issue['title']),
      status: String((issue['state'] as Node)['name']),
      labels: listOf(issue['labels']).map((label) => String(label['name'])),
      assignee: (issue['assignee'] as User | null)?.displayName ?? null,
      comments: this.comments
        .filter((comment) => comment['issue'] === issue)
        .map((comment) => ({
          author: (comment['user'] as User).displayName,
          body: String(comment['body']),
        })),
      polled: this.polled.has(issue['id']),
    };
  }

  /** The data of a document's answer, or null where Linear finds no such issue. */
  answer(me: User, operation: string, variables: Node): Node | null {
    const matching = (all: Node[], filter: unknown) =>
      all.filter((node) => matches(node, filter, me));
    switch (operation) {
      case 'Viewer':
        return { viewer: me, organization: { urlKey: this.urlKey } };
      case 'Issue':
      case 'Read':
      case 'States':
      case 'Teams':
      case 'OwnLabels': {
        const issue = this.byKey(variables['id']);
        if (!issue) return null;
        if (operation !== 'Issue') return { issue };
        const own = this.comments.filter((comment) => comment['issue'] === issue);
        return { issue: { ...issue, comments: page(own, variables, 'createdAt') } };
      }
      case 'Issues':
      case 'Find':
        return {
          issues: page(matching(this.issues, variables['filter']), variables, 'updatedAt'),
          teams: nodes(matching([this.team], variables['teams'])),
        };
      case 'Search': {
        const words = { title: { containsIgnoreCase: variables['term'] } };
        const found = matching(matching(this.issues, variables['filter']), words);
        return { searchIssues: page(found, variables, 'updatedAt') };
      }
      case 'Comments':
      case 'Newest': {
        // A poll reads the newest comments of each issue that changed, and of no other.
        const read = variables['filter'] as { issue?: { id?: { eq?: string } } } | undefined;
        this.polled.add(read?.issue?.id?.eq);
        return {
          viewer: me,
          comments: page(matching(this.comments, variables['filter']), variables, 'createdAt'),
        };
      }
      case 'Labels':
        return { issueLabels: nodes(matching(LABELS, variables['filter'])) };
      case 'Comment': {
        const input = variables['input'] as { issueId: string; body: string };
        const issue = this.byKey(input.issueId);
        if (!issue) return null;
        const id = randomUUID();
        const url = `${String(issue['url'])}#comment-${id.slice(0, 8)}`;
        const createdAt = new Date().toISOString();
        const comment = { id, url, body: input.body, createdAt, issue, user: me };
        this.comments.push(comment);
        return { commentCreate: { success: true, comment: { id, url } } };
      }
      case 'Update': {
        const issue = this.byKey(variables['id']);
        if (!issue) return null;
        this.update(issue, variables['input'] as Record<string, unknown>);
        return { issueUpdate: { success: true } };
      }
      case 'Link':
        return { attachmentCreate: { success: true, attachment: { id: randomUUID() } } };
      default:
        throw new Error(`No such document in the e2e Linear: ${operation}`);
    }
  }

  private update(issue: Node, input: Record<string, unknown>): void {
    const state = STATES.find((one) => one.id === input['stateId']);
    if (state) issue['state'] = state;
    const added = (input['addedLabelIds'] ?? []) as string[];
    const removed = (input['removedLabelIds'] ?? []) as string[];
    const worn = new Set(listOf(issue['labels']).map((label) => String(label['id'])));
    added.forEach((id) => worn.add(id));
    removed.forEach((id) => worn.delete(id));
    issue['labels'] = nodes(LABELS.filter((label) => worn.has(label.id)));
    issue['updatedAt'] = new Date().toISOString();
  }
}

export class LinearStub {
  private readonly workspaces = new Map<string, Workspace>();

  isPath(path: string): boolean {
    return path === '/graphql';
  }

  workspace(urlKey: string): Workspace {
    let workspace = this.workspaces.get(urlKey);
    if (!workspace) this.workspaces.set(urlKey, (workspace = new Workspace(urlKey)));
    return workspace;
  }

  handle(request: Request, response: ServerResponse): void {
    const key = /^lin_api_e2e_([a-z0-9]+)_([a-z-]+)$/.exec(request.headers['authorization'] ?? '');
    if (!key) {
      return sendJson(response, 401, {
        errors: [
          {
            message: 'Authentication required, not authenticated',
            extensions: {
              type: 'authentication error',
              code: 'AUTHENTICATION_ERROR',
              userPresentableMessage: 'You need to authenticate to access this operation.',
            },
          },
        ],
      });
    }
    const workspace = this.workspace(`e2e-${key[1]}`);
    const asked = request.json<{ query: string; variables?: Node }>();
    const operation = /^(?:query|mutation) ([A-Za-z]+)/.exec(asked.query)?.[1] ?? '';
    const data = workspace.answer(workspace.user(key[2]), operation, asked.variables ?? {});
    if (data) return sendJson(response, 200, { data });
    sendJson(response, 200, {
      errors: [
        {
          message: 'Entity not found: Issue',
          extensions: {
            type: 'invalid input',
            code: 'INPUT_ERROR',
            userPresentableMessage: 'Could not find referenced Issue.',
          },
        },
      ],
    });
  }
}
