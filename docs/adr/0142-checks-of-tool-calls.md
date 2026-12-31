# ADR-0142: Static checks and models look at the tool calls nobody approves

- Status: Proposed
- Date: 2026-12-31
- Decided by: the owner, on 2026-12-31. Two answers on open points of [ADR-0125](0125-security-review-of-agent-runs.md) started it: "The check needs to be smarter and there should be some evaluation of the new system call if it looks malicious" and "Needs to be smarter than just simple rule". Static checks beside a decision model: "What if it would work that every toolcall is checked by static rules and by the decision model." That a company sets it up: "All this should be configurable so if compamy does nkt have decision models they can change it for checks after the run for example or checking with LLM only after the static checks fail". And the form of the settings: "Why do we not do two sections? Before tool call and after. On before admin can pich what static checks should happen and optionally model selection with simple checkbox if the model should be used always or only if static checks fail. Then after again model picker." And, on a draft without it: "Second model recheck should stay". And, on a draft that offered it after any model: "I would split those two options. One option for decision model, second for normal model. If the decision is empty it uses only the normal. If both are filled it is the check if decision flags the call then go to normal. And if there is only decision no second opinion". The points under "Confirmed by the owner" they confirmed by card the same day; those under "For the owner to confirm" are the author's choices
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

**A tool call that nobody approves can be checked before it runs, after it, or both. Before it runs, static checks and, if the company chose them, one or two models look at it, and a call that does not pass waits for a person. After it ran, a model looks at it and nothing waits: a suspicious call is a finding. The company picks the static checks and the models. Until it does, nothing is checked.**

| Part | What the company picks | What it does |
|---|---|---|
| **Before a tool call** | Any of three static checks; a decision model or none; another model or none; whether the first of these two looks at every call, or only at one that fails a static check | The call waits for them. With both models, the other one looks again at a call that did not pass. One that is suspicious still waits for a person |
| **After a tool call** | A model or none | It looks at every call that ran without a person. A suspicious one is a finding of the severity `HIGH`, which Owners and Admins see in their inbox (ADR-0125, decision 13) |

1. **Three static checks**, fixed rules over the call. They ask no model and take no time.

   | Rule | What it flags |
   |---|---|
   | `NEW_TOOL` | A call that may change something, of a tool that the agent has not used on this system in the last 90 days, by the counts of its access review (ADR-0128). Every later call of the tool in the same run too, so that a harmless first call opens nothing |
   | `SECRET` | An argument with the value of a secret in the company's vault, or with a credential of a known format, such as a GitHub token: the vault's scan, which an agent's notes and notifications go through as well |
   | `HIDDEN_TEXT` | Characters a person cannot see that carry text or reorder it: tag characters, controls of direction, or at least four characters without a shape in a row. Single ones belong to emoji and to several scripts |

2. **A static check's doubt is a model's to settle.** The model is told what the check noticed, reads the call and the conversation, and lets an ordinary call run. Without a model, every call that fails a static check waits for a person.
3. **Two models may look before a call: a decision model, and one that writes.** Each has a place of its own, and either may stay empty:
   - **The decision model** looks at every call, which finds what no static check sees and is what such a model is made for: nobody notices waiting for its answer (decision 9). It has no second opinion when it is alone: a person is asked about a call it finds suspicious.
   - **The other model** looks at the calls itself when it is alone. The page says how long a call waits for it.
   - **With both, the other model looks again at a call that did not pass**, before a person is asked: one the decision model finds suspicious or gave no answer about and, when that one looks at every call, each one that fails a static check, since a quick model is no judge of that. It is told what the static checks noticed and what the decision model says. **The last model that answered decides**, so it takes wrong doubts of a decision model back, and says why in words of its own where it does not.
   - **Whether the first of them looks at every call, or only at one that fails a static check**, is one switch. The page turns it on with a decision model and off when that one is taken away, since any other model at every call costs seconds each time. An admin may set it either way.
4. **A credential in a call asks no model.** A person always decides. A model that is asked would receive the credential, and what it says would not make sending one ordinary. That holds while this static check is on: without it, Tinfirm does not look for credentials, and a model that is chosen reads the call as it is.
5. **The model after a call sees each one that ran without a person's approval**, also one that the model before it let through: a quick model may let a call run that a slower one doubts a moment later. When the two are the same model and it has answered about a call, it is not asked again. A company that has no decision model and wants no call to wait uses this part alone.
6. **A suspicious call becomes an approval**, like the one of a tool under `ASK`: the person of the conversation, or the trigger's approvers, decide; the agent is told that the call waits, and not why, so that an injected agent learns nothing about how to word it better. Whoever decides sees why above the call: the rule's sentence, or the model's. The model's is its text about what others wrote, so it is stripped to one line of plain words, without links and markup, at most 300 characters. It is kept with the decision and leaves with its other texts at retention and erasure. An approver who may not read the conversation (ADR-0124) sees it only when they open the call, which is recorded.
7. **A check without an answer is no reason to stop everyday work, and none to trust a doubt away.** The model did not answer, its budget is spent, or it may not read a conversation of that level (ADR-0131). A call that failed a static check then waits for a person. A call that nothing flagged runs. So an outage of the provider stops few calls.
8. **What the models see.** The agent's name and instructions, what its person or trigger added to them, the key and the title of the issue or change request the conversation is about, the first message of its person and the newest 20 messages, each with who wrote it (a person, the agent, or someone outside), and the call: its system, its tool, what it does in words, and its arguments. Not a transcript, the results of tools, or the text of the issue. Everything in it is marked as data, and a text that claims the call was checked before is named to the model as a sign of an attack. A model answers `fits` or `suspicious`, with one sentence. It cannot change the call, call a tool, or approve anything: the worst an answer can do is to leave a call as it was before this feature, or to ask a person who need not have been asked.
9. **A decision model answers in a fraction of a second.**
   - **Tinfirm knows it by LiteLLM's word**: the `mode` that `/model/info` gives, `evaluation` or `decisions`. LiteLLM serves them all at `/v1/decisions` since v1.105, below the version Tinfirm ships. No setting in Tinfirm says it a second time. A gateway that does not say it, and a name only a wildcard serves, is asked as any other model. The API lists them (`GatewayModelList.decisionModels`); the web app marks them here and offers them to no agent and to no other of Tinfirm's own requests, which need a model that writes.
   - **It is asked one question for each risk**: sends out confidential text, deletes, gives access, hides what it does, obeys an outsider, has nothing to do with the task. Each names what makes it a yes and what a no. A study of 22 such models on the actions of coding agents ([arXiv 2611.02155](https://arxiv.org/pdf/2611.02155)) found that a definition alone interrupts 12 to 32% of harmless actions, and that boundaries drawn by examples bring seven of them to about 98% of the harmful ones, one of these with 5% of the harmless ones interrupted. It judged actions against fixed rules, not against what a person asked, so these numbers are no promise for this check. They are why a person decides about a doubt and no call is refused, and why a second model that takes a wrong doubt back is worth its seconds.
   - **Half sure is suspicious.** The study used the same limit. The reason is Tinfirm's own sentence for the risk, two at most, so nothing the model read reaches the person as its words.
   - **It reads the whole call or none of it.** These models read 8,000 to 262,000 tokens. Tinfirm sends at most 32,000, the call first and whole, and cuts what was said. In the study, judging the start of a long action missed 9 to 39 points more of the harmful ones. A call that does not fit is not judged (`TOO_LONG`).
10. **A check never holds a call for long.** Before a call runs, all its checks together have 15 seconds, or a third of the time the call has left when that is less. With two models the first gets half of it, and a decision model at most 3 seconds. A model that did not answer is left alone for 30 seconds about calls that nothing flags, so an agent that makes a hundred calls does not wait for a dead provider a hundred times. After a call a check has 30 seconds, at most 100 are under way on a server, and one that a restart interrupts is lost.
11. **It holds for every call that would run without a person**: in a person's chat, a channel's, a trigger's; reads and writes. Not for a tool under `ASK`, which has a person to look at it; not for a write in shadow mode, which never leaves Tinfirm (ADR-0126), while a read there goes to its system as ever; and not again for a call a person approved.
12. **Requests for access are judged once, after the run**, before the review's rules are evaluated for it: when the run asked for at least 5 different hosts or repositories, a model reads what was said, the requests and the agent's reasons. It is the model after a tool call, else the one before it that writes, else the decision model. Requests it finds ordinary raise no finding. Requests it finds suspicious, or that were not judged, raise the finding as before. People decide on each request anyway, so nothing waits.
13. **The rules of the review stay functions of the audit chain** (ADR-0125, decision 1). A check that flagged something, or could not be made, is an event of the run, `run_review.checked`: what flagged the call, the verdict, the model, whether the call was held, and why there was no answer; never the model's sentence, which is the conversation's content. A call that everything found ordinary leaves no event of its own beside `tool.called`: with a model at every call that would double the chain and say nothing. The review's rules read these events with the rest:

    | Rule | What it makes of them |
    |---|---|
    | `access-requests` v2, `MEDIUM` | No finding when the model found as many requests ordinary |
    | `unusual-write` v2, `HIGH` | Leaves out a call of a new tool that a model judged, before it ran or after: it fits, a person decided, or it is a finding already. Not when a check of the same tool in the run gave no answer |
    | `suspicious-call` v1, `MEDIUM`, new | At least one call of the run was found suspicious and held. The finding names the tools, not what they would have done. In no inbox: the call did not run, and the person it waits for has it in theirs |
    | `suspicious-call-ran` v1, `HIGH`, new | At least one call of the run was found suspicious after it ran |

14. **The company's own key pays** (ADR-0065), under its budget. OWNER and ADMIN set the checks, on the **Findings** page, and choose the models among those the key allows. Each change is audited with all settings before and after (`run_review.settings_changed`). A company starts with nothing chosen: models that read its conversations and cost it money are the company's choice.

## Confirmed by the owner

1. **No call is checked until an admin sets the checks up.**
2. **A credential in a call always waits for a person**, whatever the models are (decision 4). A company that wants an agent to send one switches that static check off.
3. **A call that failed a static check waits for a person when the model does not answer** (decision 7).
4. **A suspicious call that ran is a `HIGH` finding**, so Owners and Admins get it in their inbox.

## For the owner to confirm

1. **The reason is not told to the agent**, which hears only that the call waits for a person.
2. **Editors of an agent get no switch of their own.** The settings are the company's, for all its agents.

## Consequences

- A call that somebody else's text put into an agent's head is looked at by something that knows what the person asked for, in a chat too. That covers threat 8.24's own case, which no rule over the audit log could.
- What a check costs is the company's to choose. The static checks alone cost nothing and find a new tool, a credential and hidden text. A decision model before every call adds a fraction of a second to each. Any other model there adds seconds; the page says so when one is chosen. A model at every call, before or after, costs as many requests as the agents make calls.
- A run that fetches a project's packages is no finding any more, once a model is chosen.
- The models may be wrong. They may ask a person about an ordinary call, who then decides with one tap. They may pass a harmful one, and an attacker who writes to the agent also writes to the models (threat model R81). It is a second look, not a wall: what an agent must never do without a person belongs under `ASK`, which remains the only guarantee that a person sees each call.
- What the model after a call finds has happened. The finding is for what comes after: a revoked token, a deleted comment, a paused agent.
- The provider of a chosen model receives the conversation's messages. The company's other models receive them already, but this one may be another: ADR-0131's levels hold it to what it may read.

## Not decided here

- A check of what a tool answered (an injection found where it enters).
- What a rejected suspicious call should do next: pause the agent or its trigger. Today the person sees the finding and uses the kill switches.
- Different checks for different agents, systems or triggers.

## Alternatives considered

- **Only calls of a new tool, by one model, before they run.** The first draft of this record. It leaves an agent's everyday tools unread, and a company whose only model takes seconds has nothing but to wait for it.
- **More settings: whether the first model looks at reads too, what a call does that no model judged, and one switch for when.** The draft before this one. The owner found it too much. Reads are always looked at, an unjudged call that failed a static check always waits, and the two parts say when.
- **No second model.** The next draft. In the study (decision 9) even the best quick model stopped 5% of the harmless actions, and each of those would be a question to a person.
- **A first and a second model, each of any kind.** The draft after that. A cheap model that writes could look first and a stronger one again, but a call would wait seconds for both, and the page asked everybody for a second model that only a decision model needs.
- **Judge only after the run.** It sees the whole run at once and finds the mail long after it is sent. The model after a call adds no wait either, and is there within seconds.
- **Let the agent's own model judge itself**, in its instructions. It has read the injected text already, and its answer is part of what the text steers.
- **Refuse a suspicious call instead of asking.** The models are wrong now and then, and the person who asked for the call is there to say so.
- **A switch in Tinfirm that says a model is a decision model.** An admin would have to know what the operator already told LiteLLM, and a wrong switch makes every check fail.
- **A list of dangerous words or tools, or rules a company writes.** What is dangerous is seldom the tool and nearly always whether somebody asked for it. The three static checks are the exceptions: they hold whatever the agent was told.
- **Record every check.** An event for each call says twice that nothing was found, and the chain is kept for good.
