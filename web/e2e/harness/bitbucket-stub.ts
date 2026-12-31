/**
 * A minimal Bitbucket for the e2e runs (ADR-0141), in the spirit of the server's `FakeBitbucket`
 * (server/src/test/java/.../support/FakeBitbucket.java): Cloud's API 2.0 at `<stubs>/bitbucket/<site>/2.0` and Data
 * Center's REST API at `<stubs>/bitbucket/<site>/rest`, the two base URLs Tinfirm takes in place of the real ones.
 *
 * - **Sites by token.** `bitbucket-e2e_<tag>_<login>` is the token of the account `<login>` on the site `e2e-<tag>`, so
 *   two tests never share one; any other token is refused.
 * - **Pull requests.** A spec puts and reads them through the control API, and Tinfirm comments on them.
 *
 * Only what the slices ask is here: listing, reading, commenting. The server's tests hold the rest. TEST FIXTURE ONLY:
 * the tokens are test values.
 */
import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { bearer, type Request, sendJson } from './http-util.ts';

type Node = Record<string, unknown>;

/** A pull request a spec puts on a site: every field it leaves out keeps what the pull request has. */
export interface BitbucketPullInput {
  /** `acme/shop`, or `SHOP/web` on Data Center. */
  repository: string;
  /** Absent for a new one. */
  number?: number;
  title?: string;
  description?: string;
  branch?: string;
  /** The author's login. */
  author?: string;
  /** The logins of who is asked to review. */
  reviewers?: string[];
}

/** A pull request as a spec reads it. */
export interface BitbucketPullState {
  repository: string;
  number: number;
  title: string;
  reviewers: string[];
  comments: { author: string; text: string }[];
  /** Whether a poll has read it: from then on a new reviewer is something that happened to it. */
  polled: boolean;
}

interface Comment {
  id: number;
  author: string;
  text: string;
  at: Date;
}

interface Pull {
  repository: string;
  number: number;
  title: string;
  description: string;
  branch: string;
  author: string;
  reviewers: string[];
  sha: string;
  version: number;
  created: Date;
  updated: Date;
  comments: Comment[];
  polled: boolean;
}

const CLOUD = /^\/2\.0\/repositories\/([^/]+\/[^/]+)\/pullrequests(?:\/(\d+)(\/comments)?)?$/;
const DATA_CENTER =
  /^\/rest\/api\/latest\/projects\/([^/]+)\/repos\/([^/]+)\/pull-requests(?:\/(\d+)(\/[a-z]+)?)?$/;

let nextId = 1_000;

/** The numeric id Data Center gives an account, the same for a login each time. */
const ids = new Map<string, number>();

function idOf(login: string): number {
  if (!ids.has(login)) ids.set(login, ++nextId);
  return ids.get(login)!;
}

class Site {
  private readonly name: string;
  private readonly pulls: Pull[] = [];

  constructor(name: string) {
    this.name = name;
  }

  put(input: BitbucketPullInput): BitbucketPullState {
    let pull = this.pulls.find(
      (p) => p.repository === input.repository && p.number === input.number,
    );
    if (!pull) {
      pull = {
        repository: input.repository,
        number: this.pulls.filter((p) => p.repository === input.repository).length + 1,
        title: 'A change',
        description: '',
        branch: 'feature',
        author: 'dana',
        reviewers: [],
        sha: randomUUID().replaceAll('-', '') + '0a1b2c3d',
        version: 0,
        created: new Date(),
        updated: new Date(),
        comments: [],
        polled: false,
      };
      this.pulls.push(pull);
    }
    const { number: _number, ...changes } = input;
    Object.assign(pull, changes, { updated: new Date(), version: pull.version + 1 });
    return this.read(pull.repository, pull.number);
  }

  read(repository: string, number: number): BitbucketPullState {
    const pull = this.pulls.find((p) => p.repository === repository && p.number === number);
    if (!pull) throw new Error(`No pull request ${repository}#${number} on ${this.name}`);
    return {
      repository,
      number,
      title: pull.title,
      reviewers: pull.reviewers,
      comments: pull.comments.map(({ author, text }) => ({ author, text })),
      polled: pull.polled,
    };
  }

  answer(path: string, request: Request, response: ServerResponse): void {
    const token = /^bitbucket-e2e_([a-z0-9]+)_([a-z]+)$/.exec(
      bearer(request.headers.authorization) ?? '',
    );
    const login = token && `e2e-${token[1]}` === this.name ? token[2] : null;
    if (path === '/rest/api/latest/application-properties') {
      if (login) response.setHeader('X-AUSERNAME', login).setHeader('X-AUSERID', `${idOf(login)}`);
      return sendJson(response, 200, { version: '9.4.0', displayName: 'Bitbucket' });
    }
    if (!login) return refuse(response, 401, 'The token is not one of this site.');
    if (path === '/2.0/user') return sendJson(response, 200, cloudPerson(login));
    const cloud = CLOUD.exec(path);
    if (cloud)
      return this.pullRequests(true, cloud[1], cloud[2], cloud[3], login, request, response);
    response.setHeader('X-AUSERNAME', login).setHeader('X-AUSERID', `${idOf(login)}`);
    const own = DATA_CENTER.exec(path);
    if (own) {
      const repository = `${own[1]}/${own[2]}`;
      return this.pullRequests(false, repository, own[3], own[4], login, request, response);
    }
    refuse(response, 404, `Nothing at ${path}`);
  }

  private pullRequests(
    cloud: boolean,
    repository: string,
    number: string | undefined,
    part: string | undefined,
    login: string,
    request: Request,
    response: ServerResponse,
  ): void {
    const shown = cloud ? cloudPull : dataCenterPull;
    if (!number) {
      // Newest change first, as Tinfirm asks for it, and on Cloud since the moment its query names.
      const since = /updated_on >= (\S+)/.exec(request.query.get('q') ?? '')?.[1];
      const found = this.pulls
        .filter((p) => p.repository.toLowerCase() === repository.toLowerCase())
        .filter((p) => !since || p.updated.getTime() >= Date.parse(since))
        .toSorted((a, b) => b.updated.getTime() - a.updated.getTime());
      for (const pull of found) pull.polled = true;
      return sendJson(response, 200, { values: found.map(shown), isLastPage: true });
    }
    const pull = this.pulls.find(
      (p) => p.repository.toLowerCase() === repository.toLowerCase() && p.number === Number(number),
    );
    if (!pull) return refuse(response, 404, 'Pull request not found');
    const comment = (c: Comment) => (cloud ? cloudComment(pull, c) : dataCenterComment(c));
    if (request.method === 'GET' && !part) return sendJson(response, 200, shown(pull));
    if (request.method === 'GET' && part === '/comments') {
      return sendJson(response, 200, { values: pull.comments.toReversed().map(comment) });
    }
    if (request.method === 'GET' && part === '/activities') {
      const values = pull.comments.toReversed().map((c) => ({
        action: 'COMMENTED',
        commentAction: 'ADDED',
        comment: comment(c),
      }));
      return sendJson(response, 200, { values, isLastPage: true });
    }
    if (request.method === 'POST' && part === '/comments') {
      const body = request.json<{ text?: string; content?: { raw: string } }>();
      const said: Comment = {
        id: ++nextId,
        author: login,
        text: body.content?.raw ?? body.text ?? '',
        at: new Date(),
      };
      pull.comments.push(said);
      if (cloud) pull.updated = said.at;
      return sendJson(response, 201, comment(said));
    }
    refuse(response, 405, 'Method not allowed');
  }
}

/** One body with the message where Cloud and where Data Center have it. */
function refuse(response: ServerResponse, status: number, message: string): void {
  sendJson(response, status, { type: 'error', error: { message }, errors: [{ message }] });
}

function link(pull: Pull): string {
  return `https://bitbucket.org/${pull.repository}/pull-requests/${pull.number}`;
}

function capitalized(login: string): string {
  return login[0].toUpperCase() + login.slice(1);
}

function cloudPerson(login: string): Node {
  return {
    type: 'user',
    account_id: `712020:${idOf(login)}`,
    nickname: login,
    display_name: capitalized(login),
  };
}

function cloudPull(pull: Pull): Node {
  const repository = { full_name: pull.repository, uuid: `{${pull.repository}}` };
  return {
    id: pull.number,
    title: pull.title,
    description: pull.description,
    state: 'OPEN',
    draft: false,
    author: cloudPerson(pull.author),
    source: {
      branch: { name: pull.branch },
      commit: { hash: pull.sha.slice(0, 12) },
      repository,
    },
    destination: { branch: { name: 'main' }, repository },
    reviewers: pull.reviewers.map(cloudPerson),
    comment_count: pull.comments.length,
    created_on: pull.created.toISOString(),
    updated_on: pull.updated.toISOString(),
    links: { html: { href: link(pull) } },
  };
}

function cloudComment(pull: Pull, comment: Comment): Node {
  return {
    id: comment.id,
    content: { raw: comment.text },
    user: cloudPerson(comment.author),
    created_on: comment.at.toISOString(),
    deleted: false,
    links: { html: { href: `${link(pull)}#comment-${comment.id}` } },
  };
}

function dataCenterPerson(login: string): Node {
  return { id: idOf(login), name: login, displayName: capitalized(login) };
}

function dataCenterPull(pull: Pull): Node {
  const [key, slug] = pull.repository.split('/');
  const repository = { slug, id: idOf(pull.repository), project: { key } };
  return {
    id: pull.number,
    version: pull.version,
    title: pull.title,
    description: pull.description,
    state: 'OPEN',
    draft: false,
    createdDate: pull.created.getTime(),
    updatedDate: pull.updated.getTime(),
    author: { user: dataCenterPerson(pull.author) },
    fromRef: { id: `refs/heads/${pull.branch}`, latestCommit: pull.sha, repository },
    toRef: { id: 'refs/heads/main', repository },
    reviewers: pull.reviewers.map((login) => ({ user: dataCenterPerson(login), role: 'REVIEWER' })),
    properties: { commentCount: pull.comments.length },
    links: { self: [{ href: link(pull) }] },
  };
}

function dataCenterComment(comment: Comment): Node {
  return {
    id: comment.id,
    text: comment.text,
    author: dataCenterPerson(comment.author),
    createdDate: comment.at.getTime(),
    comments: [],
  };
}

/** Every site of the run, by the name in its base URL. */
export class BitbucketStub {
  private readonly sites = new Map<string, Site>();

  isPath(path: string): boolean {
    return path.startsWith('/bitbucket/');
  }

  site(name: string): Site {
    if (!this.sites.has(name)) this.sites.set(name, new Site(name));
    return this.sites.get(name)!;
  }

  handle(request: Request, response: ServerResponse): void {
    const [, , name, ...rest] = request.path.split('/');
    this.site(name).answer(`/${rest.join('/')}`, request, response);
  }
}
