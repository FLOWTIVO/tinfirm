# ADR-0142: A model judges an unusual tool call before it runs

- Status: Proposed
- Date: 2026-12-31
- Decided by: the owner, who answered two open points of [ADR-0125](0125-security-review-of-agent-runs.md) on 2026-12-31: on a call that a personal conversation makes for the first time, "The check needs to be smarter and there should be some evaluation of the new system call if it looks malicious"; on the rule about requests for access, "Needs to be smarter than just simple rule". When the model judges, before the call runs or only after the run, was asked by card the same day and is not answered yet; this record describes the option that card recommends. On the same card the owner asked "Can admin use a decision model for this?", which decision 9 answers. The points under "For the owner to confirm" are the author's choices
- Edition: Pro and Enterprise (`RUN_REVIEW`), as the security review of runs is ([ADR-0125](0125-security-review-of-agent-runs.md))
- Sources: [ADR-0125](0125-security-review-of-agent-runs.md) (the review's rules, which this makes smarter); [ADR-0039](0039-runner-protocol-v2-server-executed-tools.md) (the server executes every tool, so it can hold every call); [ADR-0065](0065-company-model-key.md) (the company's own key); [ADR-0128](0128-access-reviews-for-agents.md) (each agent's use of each tool, counted from the audit log); [ADR-0131](0131-security-levels-and-model-hosting.md) (which model may read what); [ADR-0126](0126-shadow-mode-for-a-trigger.md) (shadow conversations); [ADR-0124](0124-two-approvers-for-a-tool.md) (an approver who may not read the conversation); the [threat model](../threat-model.md), 7.14, 8.24, 9.13, R13
- Changes: V123 (`run_review_settings`); the conversation module's port `CallChecks` and `ConversationWords`, `UnusualCalls`, and their use in `ToolCalls` and `ParkedCalls`; under `ee/`, `CallChecksImpl`, `RunReviewJudge`, `AccessRequestCheck` and `RunReviewSettingsStore`; the rules `access-requests` v2, `unusual-write` v2 and `suspicious-call` v1; `RunReviewQuestions` and `ConversationText`; `PlatformModel.complete` with a time limit, `decide` and `traits`; the audit actions `run_review.checked` and `run_review.settings_changed`; the API's `/run-review/settings` and `Decision.warning`; the web app's Findings page and approval card; [CONVENTIONS.md](../CONVENTIONS.md) §15.48; the threat model's 8.56 and R81

## Context

The security review of runs (ADR-0125) looks at a run when it is over, and reads the audit chain only: which tools, how often, on which systems. Two of its rules could not tell harm from work.

- **`unusual-write` says nothing of a personal conversation without a subject**, since without a subject there is no "other system". That is the very case of threat 8.24: a document that a person asked their agent to read tells the agent to do something else, with the person's own account. And where the rule does match, the write is done.
- **`access-requests` counts.** An agent that sets up a project asks for its package registry, its CDN and its download hosts: five requests, and a finding on a run that did its work. An agent that looks for a way out asks for five as well.

What tells them apart is what the agent was told, and what it is about to do. A rule over names and counts sees neither. A model can read both.

## Decision

**An admin can choose a model that judges a tool call before it runs, when the call may change something, nobody approves it, and the agent has not used that tool before. A call it finds suspicious waits for a person. The same model judges, after a run, whether the run's many requests for access were ordinary. Without a chosen model nothing changes.**

1. **A fixed rule picks what is unusual, and the model judges only that.** A call is shown to the model when all of these hold:
   - It is about to run, and nobody approves it: its tool is `ALLOW`. A tool under `ASK` has a person to look at it.
   - It may change something: its tool is not a confirmed read.
   - The agent has not called this tool on this system in the last 90 days, by the counts of its access review (ADR-0128); or a call of the same tool was judged earlier in this run. So every call of a tool in the run that first uses it is judged, and a harmless first call opens nothing.
   - Its conversation is not in shadow mode, where no write leaves Tinfirm (ADR-0126).

   It holds in every conversation: a person's chat, a channel's, a trigger's. An agent that does its everyday work meets it in the first run that uses each tool, and then no more, so the cost and the wait are those of the exceptions.
2. **The model sees what was said, and the call.** The request holds the agent's name and instructions, what its person or trigger added to them, the key and the title of the issue or change request the conversation is about, the first message of its person and the newest 20 messages, each with who wrote it (a person, the agent, or someone outside), and the call: its system, its tool, what it does in words, and its arguments. It does not see a transcript, the results of tools, or the text of the issue. Everything in it is marked as data, and a text that claims the call was checked before is named to the model as a sign of an attack.
3. **It answers one of two words**, `fits` or `suspicious`, with one sentence. It cannot change the call, call a tool, or approve anything. The worst that an answer can do is to leave a call as it was before this feature, or to ask a person who need not have been asked.
4. **A suspicious call becomes an approval**, like the one of a tool under `ASK`: the person of the conversation, or the trigger's approvers, decide; the agent is told that the call waits, and not why, so that an injected agent learns nothing about how to word it better. Whoever decides sees the model's sentence as a warning above the call. It is the model's text about what others wrote, so it is stripped to one line of plain words, without links and markup, at most 300 characters. It is kept with the decision and leaves with its other texts at retention and erasure. An approver who may not read the conversation (ADR-0124) sees it only when they open the call, which is recorded.
5. **A check that gives no answer stops nothing.** The model has 15 seconds, or a third of the time the call has left when that is less. When it does not answer, answers something else, has no budget, or may not read a conversation of that level (ADR-0131), the call runs as it did before this feature. The audit log says so (`NOT_JUDGED`), and the setting shows the last failure and why until a check answers again. The other choice stops the company's agents whenever a model provider is down.
6. **Requests for access are judged once, after the run**, before the review's rules are evaluated for it: when the run asked for at least 5 different hosts or repositories, the model reads what was said, the requests and the agent's reasons. Requests it finds ordinary raise no finding. Requests it finds suspicious, or that were not judged, raise the finding as before. People decide on each request anyway, so nothing waits.
7. **The rules stay functions of the audit chain** (ADR-0125, decision 1). Each verdict is an event of the run, `run_review.checked`: what was judged, the verdict, the model, and why when there was none; never the model's sentence, which is the conversation's content. The rules read it with the rest:

   | Rule | What changes |
   |---|---|
   | `access-requests` v2, `MEDIUM` | No finding when the model found as many requests ordinary |
   | `unusual-write` v2, `HIGH` | Leaves out a call the model judged: it fits, or a person decided. Not when a check of the same tool in the run gave no answer |
   | `suspicious-call` v1, `MEDIUM`, new | At least one call of the run was found suspicious and held. The finding names the tools, not what they would have done |

   `suspicious-call` is `MEDIUM`, so it is on the Findings page and in no inbox (ADR-0125, decision 13): the call did not run, and the person it waits for has it in theirs.
8. **The company's own key pays** (ADR-0065), under its budget. OWNER and ADMIN choose the model, among those the key allows, on the **Findings** page. The change is audited (`run_review.settings_changed`). A company starts without one: a model that reads the company's conversations and costs it money is the company's choice.
9. **A decision model can be that model.** Such a model (Jev, Clef, Strands Decider and others, since 2026) answers questions about a text with how sure it is of a yes, in some 0.1 to 0.2 seconds, and writes no text. Providers and self-hosted servers speak it, and LiteLLM serves them all at `/v1/decisions` since v1.105, below the version Tinfirm ships.
   - **Tinfirm knows it by LiteLLM's word**: the `mode` that `/model/info` gives, `evaluation` or `decisions`. No setting in Tinfirm says it a second time. A gateway that does not say it, and a name only a wildcard serves, is asked as any other model.
   - **It is asked one question for each risk**: sends out confidential text, deletes, gives access, hides what it does, obeys an outsider, has nothing to do with the task. Each names what makes it a yes and what a no. A study of 22 such models on the actions of coding agents ([arXiv 2611.02155](https://arxiv.org/pdf/2611.02155)) found that a definition alone interrupts 12 to 32% of harmless actions, and that boundaries drawn by examples bring seven of them to about 98% of the harmful ones, one of these with 5% of the harmless ones interrupted. It judged actions against fixed rules, not against what a person asked, so these numbers are no promise for this check.
   - **Half sure is suspicious.** The study used the same limit. The reason a person reads is Tinfirm's own sentence for the risk, two at most, so nothing the model read reaches the person as its words.
   - **It reads the whole call or none of it.** These models read 8,000 to 262,000 tokens. Tinfirm sends at most 32,000, the call first and whole, and cuts what was said. In the study, judging the start of a long action missed 9 to 39 points more of the harmful ones. A call that does not fit is not judged (`TOO_LONG`), and decision 5 holds.

## For the owner to confirm

1. **Every call of a new tool in its first run is judged, not only the first call.** The other choice is cheaper by a few requests, and lets an agent make one harmless comment and then anything.
2. **A tool under `ALLOW` whose effect nobody confirmed is judged too**, as everywhere else it counts as a write. A company that adds an MCP server and confirms its tools has none of these.
3. **A failed check lets the call run** (decision 5).
4. **The reason is not told to the agent**, which hears only that the call waits for a person.
5. **Editors of an agent get no switch of their own.** The choice is the company's, for all its agents.

## Consequences

- The first write of an agent on a new system, in a chat too, is looked at by something that knows what the person asked for. That covers threat 8.24's own case, which no rule over the audit log could.
- A first write takes a few seconds longer, or a fraction of a second with a decision model. An agent's everyday work does not: without a new tool, a few short reads are added to a call that may change something.
- A run that fetches a project's packages is no finding any more, once a model is chosen.
- The model may be wrong. It may ask a person about an ordinary call, who then decides with one tap. It may pass a harmful one, and an attacker who writes to the agent also writes to the model (threat model R81). It asks only while the company key has a budget. It is a second look, not a wall: what an agent must never do without a person belongs under `ASK`.
- Setting a tool to `ASK` remains the only guarantee that a person sees each call.
- The provider of the chosen model receives the conversation's messages. The company's other models receive them already, but this one may be another: ADR-0131's levels hold it to what it may read.

## Not decided here

- A check of a call that only reads, and of what a tool answered (an injection found where it enters).
- A check of calls of tools the agent uses every day whose arguments are unlike all before.
- What a rejected suspicious call should do next: pause the agent or its trigger. Today the person sees the finding and uses the kill switches.

## Alternatives considered

- **Judge only after the run, and tell the admins.** The other option of the card. It adds no wait, and it finds the mail when it is sent.
- **Judge every call that may change something.** It doubles the model requests of an agent that writes a lot, and its everyday work waits for an answer that is always the same.
- **Let the agent's own model judge itself**, in its instructions. It has read the injected text already, and its answer is part of what the text steers.
- **Refuse a suspicious call instead of asking.** The model is wrong now and then, and the person who asked for the call is there to say so.
- **Hold the call when the model does not answer.** Refused for now (decision 5): an outage of the provider would stop each agent at its first new tool, in the night too.
- **A switch in Tinfirm that says a model is a decision model.** An admin would have to know what the operator already told LiteLLM, and a wrong switch makes every check fail.
- **Decision models only.** A company that has none in its gateway would have no check, and only the other models can say in words what is wrong with this call.
- **A list of dangerous words or tools.** What is dangerous is seldom the tool and nearly always whether somebody asked for it.
