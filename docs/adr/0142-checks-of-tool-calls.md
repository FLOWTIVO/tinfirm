# ADR-0142: Rules and models check the tool calls nobody approves

- Status: Proposed
- Date: 2026-12-31
- Decided by: the owner, on 2026-12-31. Two answers on open points of [ADR-0125](0125-security-review-of-agent-runs.md) started it: "The check needs to be smarter and there should be some evaluation of the new system call if it looks malicious" and "Needs to be smarter than just simple rule". Two more gave it its form. The two steps: "What if it would work that every toolcall is checked by static rules and by the decision model. If one of those checks fails it goes to LLM model to verify and explain?" And the settings: "All this should be configurable so if compamy does nkt have decision models they can change it for checks after the run for example or checking with LLM only after the static checks fail". The points under "For the owner to confirm" are the author's choices
- Edition: Pro and Enterprise (`RUN_REVIEW`), as the security review of runs is ([ADR-0125](0125-security-review-of-agent-runs.md))
- Sources: [ADR-0125](0125-security-review-of-agent-runs.md) (the review's rules, which this makes smarter); [ADR-0039](0039-runner-protocol-v2-server-executed-tools.md) (the server executes every tool, so it can hold every call); [ADR-0065](0065-company-model-key.md) (the company's own key); [ADR-0128](0128-access-reviews-for-agents.md) (each agent's use of each tool, counted from the audit log); [ADR-0131](0131-security-levels-and-model-hosting.md) (which model may read what); [ADR-0126](0126-shadow-mode-for-a-trigger.md) (shadow conversations); [ADR-0124](0124-two-approvers-for-a-tool.md) (an approver who may not read the conversation); the [threat model](../threat-model.md), 7.14, 8.24, 9.13, R13
- Changes: V123 (`run_review_settings`); the conversation module's port `CallChecks` and `ConversationWords`, `CheckedCalls`, and their use in `ToolCalls` and `ParkedCalls`; under `ee/`, `CallChecksImpl`, `CallRules`, `RunReviewJudge`, `RunReviewQuestions`, `ConversationText`, `AccessRequestCheck` and `RunReviewSettingsStore`; the rules `access-requests` v2, `unusual-write` v2, `suspicious-call` v1 and `suspicious-call-ran` v1; `PlatformModel.complete` with a time limit, `decide` and `traits`; the audit actions `run_review.checked` and `run_review.settings_changed`; the API's `/run-review/settings`, `GatewayModelList.decisionModels` and `Decision.warning`; the web app's Findings page and approval card; [CONVENTIONS.md](../CONVENTIONS.md) §15.48; the threat model's 8.56 and R81

## Context

The security review of runs (ADR-0125) looks at a run when it is over, and reads the audit chain only: which tools, how often, on which systems. Two of its rules could not tell harm from work.

- **`unusual-write` says nothing of a personal conversation without a subject**, since without a subject there is no "other system". That is the very case of threat 8.24: a document that a person asked their agent to read tells the agent to do something else, with the person's own account. And where the rule does match, the write is done.
- **`access-requests` counts.** An agent that sets up a project asks for its package registry, its CDN and its download hosts: five requests, and a finding on a run that did its work. An agent that looks for a way out asks for five as well.

What tells them apart is what the agent was told, and what it is about to do. A rule over names and counts sees neither. A model can read both.

A model costs time and money for each call, though. A chat model takes seconds. A **decision model** (Jev, Clef, Strands Decider and others, since 2026) answers yes-or-no questions about a text with how sure it is, in some 0.1 to 0.2 seconds, and writes no text. Not every company has one in its gateway.

## Decision

**A tool call that nobody approves is checked in two steps. First, fixed rules and, if the company chose one, a model that looks at every call. What either flags goes to a second model, which has the last word and says why. When this happens, which rules hold, which models look and what an unanswered check means are settings of the company. Without them nothing is checked.**

1. **Three fixed rules flag a call.** They read the call, ask no model and take no time. Each can be switched off.

   | Rule | What it flags |
   |---|---|
   | `NEW_TOOL` | A call that may change something, of a tool that the agent has not used on this system in the last 90 days, by the counts of its access review (ADR-0128). Every later call of the tool in the same run too, so that a harmless first call opens nothing |
   | `SECRET` | An argument with the value of a secret in the company's vault, or with a credential of a known format, such as a GitHub token: the vault's scan, which an agent's notes and notifications go through as well |
   | `HIDDEN_TEXT` | Characters a person cannot see that carry text or reorder it: tag characters, controls of direction, or at least four characters without a shape in a row. Single ones belong to emoji and to several scripts |

2. **A model may look at every call.** It is meant for a decision model, whose answer nobody notices waiting for, and any model may be chosen. The company says whether it looks at calls that only read too.
3. **A second model judges what was flagged.** It is told what flagged the call, and it reads the same call and conversation, with the rule that a flag may be wrong. **The last model that answered decides.** So a second model that finds the call ordinary takes the first one's doubt back, and when it does not answer the first one's verdict stands. A company may choose only one of the two models, the same one twice, or none.
4. **A credential in a call asks no model.** Before the call runs, a person always decides. A model that is asked would receive the credential, and what it says would not make sending one ordinary.
5. **When, is the company's choice**:

   | `checked` | What happens |
   |---|---|
   | `OFF` | Nothing is checked. The start for every company |
   | `BEFORE_CALL` | The call waits for its checks, and a suspicious one for a person (decision 6) |
   | `AFTER_CALL` | Nothing waits. The call runs, the checks go on beside it, and a suspicious call is a finding of the severity `HIGH`, which Owners and Admins see in their inbox (ADR-0125, decision 13) |

   A company without a decision model has two good ways: `AFTER_CALL` with any model at every call; or `BEFORE_CALL` with the rules and a model for what they flag, so that only a flagged call waits for seconds.
6. **A suspicious call becomes an approval**, like the one of a tool under `ASK`: the person of the conversation, or the trigger's approvers, decide; the agent is told that the call waits, and not why, so that an injected agent learns nothing about how to word it better. Whoever decides sees why above the call: the rule's sentence, or the model's. The model's is its text about what others wrote, so it is stripped to one line of plain words, without links and markup, at most 300 characters. It is kept with the decision and leaves with its other texts at retention and erasure. An approver who may not read the conversation (ADR-0124) sees it only when they open the call, which is recorded.
7. **What an unanswered check means is a setting too** (`holdUnanswered`). It speaks of a call that a rule flagged and no model judged: none is chosen, it did not answer, its budget is spent, or it may not read a conversation of that level (ADR-0131). Such a call waits for a person, or runs. It starts as "waits": what the rules flag is rare, so an outage of the provider stops few calls and no everyday work. A call that nothing flagged always runs, also when the model that looks at every call is down.
8. **What the models see.** The agent's name and instructions, what its person or trigger added to them, the key and the title of the issue or change request the conversation is about, the first message of its person and the newest 20 messages, each with who wrote it (a person, the agent, or someone outside), and the call: its system, its tool, what it does in words, and its arguments. Not a transcript, the results of tools, or the text of the issue. Everything in it is marked as data, and a text that claims the call was checked before is named to the model as a sign of an attack. A model answers `fits` or `suspicious`, with one sentence. It cannot change the call, call a tool, or approve anything: the worst an answer can do is to leave a call as it was before this feature, or to ask a person who need not have been asked.
9. **A decision model fits both places.**
   - **Tinfirm knows it by LiteLLM's word**: the `mode` that `/model/info` gives, `evaluation` or `decisions`. LiteLLM serves them all at `/v1/decisions` since v1.105, below the version Tinfirm ships. No setting in Tinfirm says it a second time. A gateway that does not say it, and a name only a wildcard serves, is asked as any other model. The API lists them (`GatewayModelList.decisionModels`); the web app marks them here and offers them to no agent and to no other of Tinfirm's own requests, which need a model that writes.
   - **It is asked one question for each risk**: sends out confidential text, deletes, gives access, hides what it does, obeys an outsider, has nothing to do with the task. Each names what makes it a yes and what a no. A study of 22 such models on the actions of coding agents ([arXiv 2611.02155](https://arxiv.org/pdf/2611.02155)) found that a definition alone interrupts 12 to 32% of harmless actions, and that boundaries drawn by examples bring seven of them to about 98% of the harmful ones, one of these with 5% of the harmless ones interrupted. It judged actions against fixed rules, not against what a person asked, so these numbers are no promise for this check. They are why a second model that takes a wrong doubt back is worth its seconds.
   - **Half sure is suspicious.** The study used the same limit. The reason is Tinfirm's own sentence for the risk, two at most, so nothing the model read reaches the person as its words.
   - **It reads the whole call or none of it.** These models read 8,000 to 262,000 tokens. Tinfirm sends at most 32,000, the call first and whole, and cuts what was said. In the study, judging the start of a long action missed 9 to 39 points more of the harmful ones. A call that does not fit is not judged (`TOO_LONG`).
10. **A check never holds a call for long.** Before a call runs, all its checks together have 15 seconds, or a third of the time the call has left when that is less; the first model gets half of it when a second is chosen, and a decision model at most 3 seconds. A model that looks at every call and did not answer is left alone for 30 seconds, so an agent that makes a hundred calls does not wait for a dead provider a hundred times. With `AFTER_CALL` a check has 30 seconds, at most 100 are under way on a server, and one that a restart interrupts is lost.
11. **It holds for every call that would run without a person**: in a person's chat, a channel's, a trigger's; reads and writes. Not for a tool under `ASK`, which has a person to look at it; not in shadow mode, where no write leaves Tinfirm (ADR-0126); and not again for a call a person approved.
12. **Requests for access are judged once, after the run**, before the review's rules are evaluated for it: when the run asked for at least 5 different hosts or repositories, a model reads what was said, the requests and the agent's reasons. It is the one that judges flagged calls, else the one that looks at every call, and only while the checks are on. Requests it finds ordinary raise no finding. Requests it finds suspicious, or that were not judged, raise the finding as before. People decide on each request anyway, so nothing waits.
13. **The rules of the review stay functions of the audit chain** (ADR-0125, decision 1). A check that flagged something, or could not be made, is an event of the run, `run_review.checked`: what flagged the call, the verdict, the model, whether the call was held, and why there was no answer; never the model's sentence, which is the conversation's content. A call that everything found ordinary leaves no event of its own beside `tool.called`: with a model at every call that would double the chain and say nothing. The review's rules read these events with the rest:

    | Rule | What it makes of them |
    |---|---|
    | `access-requests` v2, `MEDIUM` | No finding when the model found as many requests ordinary |
    | `unusual-write` v2, `HIGH` | Leaves out a flagged call that a model judged: it fits, or a person decided. Not when a check of the same tool in the run gave no answer |
    | `suspicious-call` v1, `MEDIUM`, new | At least one call of the run was found suspicious and held. The finding names the tools, not what they would have done. In no inbox: the call did not run, and the person it waits for has it in theirs |
    | `suspicious-call-ran` v1, `HIGH`, new | At least one call of the run was found suspicious, and nothing held it (`AFTER_CALL`) |

14. **The company's own key pays** (ADR-0065), under its budget. OWNER and ADMIN set the checks, on the **Findings** page, and choose the models among those the key allows. Each change is audited with all settings before and after (`run_review.settings_changed`). A company starts with the checks off: models that read its conversations and cost it money are the company's choice. Turned on, it starts with every rule, both models still to choose, and an unanswered check that waits for a person.

## For the owner to confirm

1. **A credential in a call always waits for a person**, whatever the models are (decision 4). A company that wants an agent to send one switches the rule off.
2. **An unanswered check of a flagged call waits for a person** until an admin says otherwise (decision 7).
3. **A suspicious call that nothing held is a `HIGH` finding**, so Owners and Admins get it in their inbox.
4. **The reason is not told to the agent**, which hears only that the call waits for a person.
5. **Editors of an agent get no switch of their own.** The settings are the company's, for all its agents.

## Consequences

- A call that somebody else's text put into an agent's head is looked at by something that knows what the person asked for, in a chat too. That covers threat 8.24's own case, which no rule over the audit log could.
- What a check costs is the company's to choose. The rules alone cost nothing and find a new tool, a credential and hidden text. A decision model adds a fraction of a second to each call. Any other model at every call adds seconds to each, and as many requests as the agents make calls; the page says so when one is chosen.
- A run that fetches a project's packages is no finding any more, once a model is chosen.
- The models may be wrong. They may ask a person about an ordinary call, who then decides with one tap. They may pass a harmful one, and an attacker who writes to the agent also writes to the models (threat model R81). It is a second look, not a wall: what an agent must never do without a person belongs under `ASK`, which remains the only guarantee that a person sees each call.
- With `AFTER_CALL` the harm is done when it is found. The finding is for what comes after: a revoked token, a deleted comment, a paused agent.
- The provider of a chosen model receives the conversation's messages. The company's other models receive them already, but this one may be another: ADR-0131's levels hold it to what it may read.

## Not decided here

- A check of what a tool answered (an injection found where it enters).
- What a rejected suspicious call should do next: pause the agent or its trigger. Today the person sees the finding and uses the kill switches.
- Different checks for different agents, systems or triggers.

## Alternatives considered

- **Only calls of a new tool, by one model, before they run.** The first draft of this record. It leaves an agent's everyday tools unread, and a company whose only model takes seconds has nothing but to wait for it.
- **One fixed order: rules, decision model, second model.** The owner's own sketch, and what the settings make of a company that has both models. A company without a decision model would have had no check.
- **Judge only after the run.** It sees the whole run at once and finds the mail long after it is sent. `AFTER_CALL` adds no wait either, and is there within seconds.
- **Let the agent's own model judge itself**, in its instructions. It has read the injected text already, and its answer is part of what the text steers.
- **Refuse a suspicious call instead of asking.** The models are wrong now and then, and the person who asked for the call is there to say so.
- **Both models must agree before a call runs.** Then the second one could only add doubt, and every wrong doubt of a fast model would reach a person.
- **A switch in Tinfirm that says a model is a decision model.** An admin would have to know what the operator already told LiteLLM, and a wrong switch makes every check fail.
- **A list of dangerous words or tools, or rules a company writes.** What is dangerous is seldom the tool and nearly always whether somebody asked for it. The three rules are the exceptions: they hold whatever the agent was told.
- **Record every check.** An event for each call says twice that nothing was found, and the chain is kept for good.
