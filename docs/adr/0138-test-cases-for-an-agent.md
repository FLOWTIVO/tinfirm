# ADR-0138: Test cases for an agent

- Status: Accepted
- Date: 2026-12-30
- Decided by: the owner, who asked on 2026-12-30 for the features of a list whose fifth is this one: save a past conversation's start as a test case of the agent, run a draft of the agent on its cases with the writes held as proposals, show the new result beside the old one, and let a person judge it. They answered the points under "Confirmed by the owner" on 2026-12-30 and 2026-12-31
- Edition: the core, in every edition
- Sources: [ADR-0126](0126-shadow-mode-for-a-trigger.md) (the gate that holds every write), [ADR-0105](0105-the-reveal-is-the-gate.md), [the package 3 contract](../reviews/2026-10-12-package-3-contract.md) §5 (versions, settings and widening)
- Changes: V113 (`agent_candidate`, `agent_test_case`, `agent_test`, `conversation.agent_candidate_id`); `AgentCandidates` and `SettingsOwner.Candidate` in the agent module; the conversation module's `AgentTests`; the retention sweep and the erasure; the API's tag `AgentTests`; the web app's page of the cases, the agent editor and the conversation page; [CONVENTIONS.md](../CONVENTIONS.md) §15.44

## Context

Whoever changes an agent's instructions finds out what the change does on the next real conversation, which may be someone else's. What it should handle is already there, in past conversations: a vague bug report, a request the agent once misread. Nothing in Tinfirm runs one of them again.

Shadow mode already holds every write of a conversation at one place, where a credential is revealed. So a turn can be repeated without a second comment on the issue. What is missing is a turn on a version of the agent that nobody saved, and a place for the two results.

Two things need care. The runs cost money, once for each case. And a saved case shows other people's words to whoever edits the agent, for as long as it exists.

## Decision

1. **A test case is how a conversation began:** a person's first message, or what a trigger's event asked. Or it is a request written for it. An agent has at most 50, each with a name.
2. **A case saved from a conversation holds a reference and no copy.** Its words are read in that conversation each time. When retention or an erasure removes them there, the case goes with them, and so does the content of its tests, which quote them. A hold on the conversation holds both.
3. **A test is a conversation of whoever runs it, with one turn, always in shadow mode.** It acts with the tester's accounts, their runtime, model and payment. What the tester set for themselves only (their instructions, servers, tool choices, memory) is left out: it would be a test of their settings. Every write is held as a proposal. It ends with its turn; it waits when the agent asks its tester something, and takes answers and no other message.
4. **It runs the agent as it is, or with a change that is not saved.** The change has the parts the editor saves (instructions, systems and tools, repositories, network hosts, skills), by the same rules. What a start ran is kept beside the agent's versions and is never one of them: nobody's settings move to it, and nobody has anything to accept.
5. **The new result stands beside the old one:** what each answered, wrote and made. The old one is the conversation's first turn, or for a written case the tester's test before. **Tinfirm compares nothing.** The tester marks the new one Better, Same or Worse.
6. **Who edits the agent does all of this.** To save a personal conversation takes its own person as well: an Owner may read it, and may not hand it to the agent's editors. A test's result is its tester's alone, since it holds what their accounts read. The other editors see that it ran, on what, and the mark.
7. **Nothing starts by itself.** No case is picked until a person picks it, and the button says how many it starts. The tester's budget or subscription limits the cost, as for any conversation of theirs.

## Confirmed by the owner

The owner answered each of these points on 2026-12-30 (the first) and 2026-12-31; the quote in italics is the answer.

1. **Who reads a saved case.** Everyone who may edit the agent: its owner and the company's Owners and Admins. The dialog says so before a conversation is saved. The alternative is a case only its author sees. *"Everyone who edits it".*
2. **A case goes with its conversation.** It keeps no copy, so a company that keeps conversations for 90 days has cases for 90 days. The alternative is a copy that outlives the conversation, which an erasure would then have to find by its words. *"Delete them together".*

## Consequences

- A change is seen on real requests before anyone gets it, and the mark says who judged it and on which change.
- A test reads live. The issue may have moved on since the old turn, so a different answer may come from the issue and not from the change. An agent that reads its own earlier comment there sees its own result.
- A comment the test did not write is not there for the test to read. An agent whose second step depends on its first write behaves differently than it would.
- The files of the first message are not part of a test. The list says so for each case that had some.
- The old turn's writes are known while the record of its tool calls is, 7 days unless the operator says otherwise. After that the comparison says they are not known, rather than that there were none.
- An erasure waits for a running test that quotes the person. It says which.

## Not decided here

- A test of a whole conversation, with its later messages.
- A model as the judge, a score, or an expected answer to compare with.
- Tests that run by themselves: at each save, on a schedule, or before a change is accepted.
- Tests of a trigger's settings. A trigger has its own preview and shadow mode.
