# ADR-0120: A conversation's own branch

- Status: Proposed
- Date: 2026-12-01
- Decided by: the owner, 2026-12-01, who chose a stored, unique branch per conversation over a check on the runner host ("your recommendation", on the analysis of the test report of 1.0.0-rc.3, R20-6)
- Edition: the core, in every edition
- Sources: the test report of 1.0.0-rc.3, rounds 18 to 20, R20-6; the package 3 contract, §5.7 (the branch `agent/{key}`); [CONVENTIONS.md](../CONVENTIONS.md) §15.6, §15.7; the code as of this date: `Branches.of`, `TurnStarter`, `RunDelivery`, `ConversationViews`, `ChangeRequestOpener`, `TurnSourceImpl`, `ConversationService.key`, the runner host's `git.rs` (it checks out `origin/<branch>` when the branch exists, and pushes with a lease on the tip it cloned)
- Amends: the package 3 contract, §5.7, and CONVENTIONS §15.7, on the branch's name. [ADR-0015](0015-multi-repository-tasks.md), superseded, named the branch `agent/<KEY>` first
- Changes: V089 (`conversation.branch`, fixed); `ConversationInfo.branch`, `branchName`, `newBranch`; `NewTurn.branch`; the four places that named the branch from the key; the API's descriptions of `Conversation.branch`, `Run.branch` and `ConversationSummary.key`; the protocol schema's descriptions (no change to the wire); CONVENTIONS §15.6, §15.7; the operator guide's restore steps

## Context

A conversation's branch was `agent/{key}` in every repository of its runs. The key is `{base}-{n}`: the agent's handle (and the subject's key), and a counter per company and base. It is unique in one company of one database, and nowhere else:

- **Two instances** that work on the same repositories (staging and production, a test instance) count their keys alone, and give the same key to different conversations.
- **Two companies** of one instance whose agents share a handle do the same.
- **A restore** sets the counter back: the next conversations get keys whose branches the removed conversations already pushed.

The runner host checks out `origin/agent/{key}` when it exists, so the new conversation's agent started from the other conversation's commits, built on them, and pushed them as its own. The pull request it opened carried them, and the opener took a pull request already open for the branch as the conversation's own. The test round reproduced it: the run `SUCCEEDED` with "pushed: true, commits: 3", on top of a foreign commit, without a warning.

## Decision

1. **Each conversation has a branch of its own, fixed at its start:** `agent/{key}-{suffix}`. The suffix is six characters of base32 (`a-z`, `2-7`) of the SHA-256 of the conversation's id, 30 bits. The key is cut so that the whole fits 100 characters, and trimmed of hyphens before the suffix's. The key stays readable in the name. The id never repeats, on any instance or after any restore.
2. **The server stores it** (`conversation.branch`, V089), and every place that names the branch reads it there: the run's branch, `run.assign`'s workspaces, the agent's prompt, the API's `Conversation.branch` and the change request's head. A trigger fixes the column for the conversation's life, as the key is fixed.
3. **A conversation from before keeps `agent/{key}`.** It has no branch stored (NULL), and `ConversationInfo.branchName` gives the old name. Nothing is backfilled, so that the branch of an open pull request never changes under it.
4. **The runner host does not change.** It gets the branch in `run.assign` as before. It needs no new feature, and an older host works with a newer server.

## Consequences

- A new conversation never starts from, builds on or adopts the pull request of another conversation's branch, whatever its key.
- Branch names are seven characters longer. The key, which people quote, is unchanged.
- The conversations that a restore removed may have left branches and pull requests on the code hosts. The restore steps tell operators to close them; a new conversation no longer runs into them.
- A conversation started before this change keeps the risk until it ends: its branch is still `agent/{key}`.

## Alternatives considered

- **The runner host refuses a remote branch that already exists on a conversation's first turn.** Rejected for now. It needs a protocol feature (the server must say which turn is the first in a repository, and which heads are the conversation's own), leaves older hosts unprotected, and needs the server to adopt a renamed branch. It could come later as a second layer.
- **A suffix from the instance or the company.** Rejected: a restore keeps both, so it does not help the case the test round met.
- **The id's first characters as the suffix.** Rejected: ids are UUIDv7, whose first characters are a timestamp.
