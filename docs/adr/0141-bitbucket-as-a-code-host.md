# ADR-0141: Bitbucket as a code host

- Status: Accepted
- Date: 2026-12-30
- Decided by: the owner, who asked on 2026-12-30 for Bitbucket in version 1.1.0, both editions: Bitbucket Cloud, and Bitbucket Data Center, since Atlassian keeps it. They answered the points under "Confirmed by the owner" on 2026-12-31
- Edition: the core, in every edition
- Sources: [the package 4 contract](../reviews/2026-10-12-package-4-contract.md) §5.4 to §5.6 (polls, edges, the write-back); [the package 3 contract](../reviews/2026-10-12-package-3-contract.md) §5.4 (fixed tools); Atlassian's documentation, read on 2026-12-30: [Bitbucket Cloud's REST API](https://developer.atlassian.com/cloud/bitbucket/rest/intro/), [Bitbucket Data Center's REST API](https://developer.atlassian.com/server/bitbucket/rest/), [the end of Bitbucket's issues and wikis](https://community.atlassian.com/forums/discussion/3193882/announcing-sunset-of-bitbucket-issues-and-wikis), [the end of life of Atlassian's Data Center products](https://www.atlassian.com/licensing/data-center-end-of-life), from which Bitbucket is excepted
- Changes: V116 (the kinds `BITBUCKET_CLOUD` and `BITBUCKET_DC` in `external_system`, `agent_system` and `trigger`); the package `system.internal.bitbucket`; `SystemKind.bitbucket`; `SystemPolls.Listing.Kind`; `OAuthProfile`; `FixedTools`; `TriggerRules`; the API's `SystemKind`; the web app's systems, agents, triggers and accounts; [CONVENTIONS.md](../CONVENTIONS.md) §15.47

## Context

A repository on Bitbucket could be used in Tinfirm as one of a **Git** host: agents clone it and push to it. Nothing more. Tinfirm opened no pull request for the pushed branch, agents could not read or comment on one, and no trigger could start on one.

The two editions share a name and little else. They are two products with two APIs, and differ from GitHub and from each other in ways that decide the design:

- Neither has issues. Cloud had them until 20 August 2026, when Atlassian removed them from the app and the API. Teams on Bitbucket keep their issues in Jira.
- Neither has labels on pull requests.
- Neither lists the pull requests of a workspace, a project or an account that changed since a time. Both list those of one repository.
- On Cloud, a comment moves when the pull request changed. On Data Center it does not: only the number of its comments grows.
- Cloud has access tokens of a repository, a project or a workspace, which belong to no account, and it does not say whose such a token is.
- Data Center has no call that says whose a token is. It names the account in the headers of its answers.
- Neither hides an HTML comment in Markdown, which is where Tinfirm keeps its marks on GitHub and GitLab.

## Decision

1. **Two kinds, `BITBUCKET_CLOUD` and `BITBUCKET_DC`,** as Jira has two. They share the tools and the polls (`BitbucketTracker`, `BitbucketPolls`), over a client of each edition's own.
2. **Pull requests are the only subjects.** Their key is `workspace/repository#12` on Cloud and `PROJECT/repository#12` on Data Center. A trigger's events are those of a change request, without labels, and with "assigned" meaning that the trigger's account was asked to review.
3. **A trigger names its repository.** It is the one place where Bitbucket asks for more than GitHub does. A scope with no repository is refused when the trigger is saved.
4. **A poll of Data Center counts comments.** It reads every open pull request of the repository, compares each one's number of comments with what the last pass saw, and reads the newest comment where it grew. On Cloud, one listing by the time of the last change is enough.
5. **Only an account's own token.** On Cloud, an API token of an Atlassian account; on Data Center, a personal HTTP access token. A token that Bitbucket names no account for is refused with the reason: with it Tinfirm could not tell its own comments from other people's, nor whether it was mentioned.
6. **Sign-in** through an OAuth consumer on Cloud and an incoming application link on Data Center.
7. **The tools** are `get`, `search`, `comment` and `close`, and a trigger's one action is **Close it**. Closing declines the pull request, since Bitbucket has no other way. A search names its repository, `repo:acme/shop login is:open`.
8. **The marks in a pull request's text** are link definitions that nothing refers to (`[//]: # (…)`), which neither edition shows. A comment of a turn's result is found again by its text, as on Jira.

## Confirmed by the owner

The owner answered these points on 2026-12-31. A quote in italics is the answer to a question of its own; the points without one were put to them in one list and accepted as built ("Accept them all").

1. **Comments on a closed pull request of Data Center are not read.** To see them, a poll would have to read every pull request there ever was.
2. **The last approver's verdict is no event.** An approval or "changes requested" starts nothing by itself; the comment that comes with it does. *"Yes, start nothing".*

## Consequences

- A company on Bitbucket gets what one on GitHub has for pull requests: agents that read and review them, triggers, the pull request opened after a turn that pushed, and the loop of review and fixes ([ADR-0140](0140-triggers-that-hear-each-other.md)). Its issues come from Jira.
- **Data Center was never tried itself.** Of Cloud, the public endpoints were read as they answer. Everything else rests on Atlassian's documentation, and the tests run against a stand-in. Atlassian documents no user name for git over HTTPS with an OAuth token on Data Center; Tinfirm sends `x-token-auth`, which Cloud documents. Where that fails, a token works.
- On Data Center, a comment deleted and another written between two polls leave the number as it was, so the new one starts nothing. A poll reads at most 1,000 open pull requests of a repository.
- Bitbucket Cloud takes 1,000 [requests an hour](https://support.atlassian.com/bitbucket-cloud/docs/api-request-limits/) from an account for a repository's data. The larger limits of paid workspaces are for access tokens, which Tinfirm does not take. A poll takes one request a repository each minute, and up to two more for each changed pull request, so about ten repositories are a comfortable number for one account.
- A repository registered under a **Git** system stays there and works as before. To get the rest, register the Bitbucket system and add the repository to it.

## Not decided here

- Approving, or asking for changes, as an agent: `comment` says it in words.
- Tasks on pull requests, builds and pipelines, code insights.
- Webhooks from Bitbucket as a hint that starts the next poll at once.
