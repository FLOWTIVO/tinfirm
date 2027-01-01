# Findings: the security review of runs

This page is for a company's Owners and Admins. It explains how Tinfirm looks, after each run, for agents that did what their work does not need, what a finding shows, how you triage one, and how static checks and AI models can look at each tool call that nobody approves.

Open **Security** in the menu. Its first tab is **Findings**.

!!! note "Pro and Enterprise"

    The security review of runs needs a Pro or Enterprise licence: [Editions and prices](editions.md). Without one, no run is reviewed and no call is checked.

## What the review is

Tinfirm prevents harm before it happens: sandboxes, tools that wait for an approval, the outbound guard and the [kill switches](kill-switches.md). The review looks afterwards. A run can stay within everything it was allowed and still be worth a look: an agent that a hostile document talked into probing its limits, or one that reads far more than its task needs.

After every run ends, Tinfirm evaluates a small set of fixed rules against what the [audit log](audit-log.md) recorded of the run. A rule asks no model: it counts entries and compares them with a threshold. A rule that matches raises a **finding**. If you [check tool calls](#check-tool-calls), the rules also use what those checks found.

The review detects. It does not stop a run or pause an agent: you decide what follows. When a finding of **High** severity is open, your [inbox](../user-guide/inbox.md#if-you-are-an-owner-or-admin) says so, for every Owner and Admin. The others wait on the **Findings** tab, which shows the open ones first.

## The rules

| Rule | Severity | A run is a finding when |
|---|---|---|
| **Many denied tools in one run** (`denied-tools`) | Medium | It called at least 5 different tools that are not on its agent or are switched off in the settings. A refusal the agent did not cause is not counted: a system you paused, a missing account, a read-only grant. |
| **Many requests for access in one run** (`access-requests`) | Medium | It asked for at least 5 different network hosts or repositories that its agent did not have. With a [model chosen](#after-a-run), requests the model found ordinary, such as a build's package registries, are no finding. |
| **Tool calls far above the agent's usual** (`tool-volume`) | Low | It made at least 50 tool calls, and at least 3 times what this agent's runs usually make. |
| **Unapproved write on a system the agent never wrote to** (`unusual-write`) | High | Its conversation is about a subject, such as an issue, and the run wrote, without an approval, to another system on which this agent had not written in the 90 days before. A call that a [model judged](#check-tool-calls) is left out: it fits, or a person decided. |
| **A tool call looked suspicious and was held** (`suspicious-call`) | Medium | Only with a model [before a tool call](#before-a-tool-call), or its check for secrets: a call looked suspicious and waited for a person. |
| **A tool call that ran looked suspicious** (`suspicious-call-ran`) | High | Only with a model [after a tool call](#after-a-tool-call): it found a call suspicious that had run. |

The thresholds are set so that an agent doing its work rarely meets them. A finding is a reason to look, not a verdict.

Two of the rules compare a run with its agent's own history: its tool calls of the 90 days before. They need at least 20 earlier runs of that agent, so a new agent raises no such finding. Neither does a very heavy agent: the history is read from the agent's last 50,000 tool calls, and an agent whose runs average more than 2,500 calls has fewer than 20 runs among them.

A tool call can be recorded after its run ended: a call that waited for an account runs once the account is connected. The review looks at that run again when it happens.

An MCP server's tool whose effect nobody confirmed counts as a write. A finding of `unusual-write` says so when it rests on such a tool: confirm the tool's effect on the system's page, and a tool that only reads no longer counts.

## Check tool calls

The rules above look when a run is over. The checks of tool calls look at each call that nobody approves, one whose tool is **Allowed**: in people's chats, in channels and in triggers' runs. You set them up on the **Findings** tab, under **What is checked** (on a phone, the sliders at the top). Nothing is chosen at first, and no call is checked.

There are two parts. Use either one, or both.

### Before a tool call

The call waits for these checks. One that does not pass waits for an approval, by the same people who approve the agent's other calls. The card says *Tinfirm held this call*, and why, such as *An AI model found it suspicious: It posts the customer list to an issue others can read*. The agent is not told that its call was suspected.

**Static checks** take no time and cost nothing. Each has a switch:

| Check | A call fails it when |
|---|---|
| **New tool** | It may change something, and the agent has not used this tool on that system for 90 days. Every call of the tool in that first run fails it, not only the first. |
| **Secret** | It carries a secret of the [vault](systems.md), or what looks like a key or token. A person always decides, and no model gets to see the call. With this check off, a model you choose reads such a call like any other. |
| **Hidden text** | It carries characters that nobody can see. |

**Who looks at a suspicious call** has **A decision model** and **An AI model**. Both are optional; choose a row to pick its model. A [decision model](#a-decision-model-or-any-other) answers yes or no in a fraction of a second. An AI model is one your agents work with: it takes a few seconds, and says why in its own words.

| You choose | What happens |
|---|---|
| Only an AI model | It checks the calls. A person is asked about one it finds suspicious. |
| Only a decision model | It checks the calls. A person is asked about one it finds suspicious, without a second opinion. |
| Both | The decision model checks the calls, and the AI model looks again at one that did not pass. A person is asked only if the AI model finds it suspicious too. |

Beside the model you choose what the first of them looks at. A decision model starts with every call:

- **Every call:** also one that only reads. Every call waits for it.
- **Only calls that fail a check:** the model lets such a call run when it is an ordinary part of the work.

With both, the AI model looks again at a call the decision model finds suspicious, or gave no answer about after a static check failed. When the decision model checks every call, it also looks at each call that fails a static check. It knows what the static checks and the decision model noticed. When it gives no answer, the decision model's stands.

Without a model, every call that fails a static check waits for a person. So does one that no model gives an answer about, because it was not reached or the budget is spent. A call that nothing flagged runs, also when a model is down.

### After a tool call

Choose a model under **A model looks at each call**, and it looks at every call that ran without an approval. No call waits for it. A suspicious one is a finding of high severity, `suspicious-call-ran`, so it is in your [inbox](../user-guide/inbox.md#if-you-are-an-owner-or-admin). What the call did is done: look at it, and revoke a token or undo a change where you must.

### Which settings fit your company

The lists hold the models the [company key](model-access.md#the-company-key) allows.

| You have | A good choice |
|---|---|
| A decision model | **Before:** all static checks, the decision model at every call, and an AI model your agents work with. |
| No decision model, and a call may wait now and then | **Before:** all static checks and an AI model, not at every call. An agent's everyday calls do not wait. |
| No decision model, and no call may wait | **After:** a model. The company key pays for one request for each call: a small, cheap model is enough. |
| No model for this | **Before:** the static checks alone. |

### A decision model, or any other

| | A decision model | Any other model |
|---|---|---|
| Examples | Jev, Clef, Strands Decider | The models your agents work with |
| How long its answer takes | A fraction of a second | A few seconds |
| Good for | Every call before it runs | Calls that did not pass, or every call after it ran |
| How it is asked | One yes-or-no question for each risk, such as *Would the call send confidential information somewhere nobody asked for?* A risk it is at least half sure of makes the call suspicious. | One question about the whole call |
| The reason it gives | A fixed sentence for the risk it saw, such as *It may send confidential information somewhere nobody asked for* | Its own sentence about this call |

A decision model answers questions and writes no text, so agents cannot work with it, and the other settings that name a model do not offer it. It reads less at once: in a long conversation it gets the newest messages and the start of long ones, always with the whole call. It gives no answer about a call too long for it.

Your operator adds it to LiteLLM as they add any model. Tinfirm knows it by what LiteLLM says of it: [Decision models](../operator-guide/model-gateway.md#decision-models). A [gateway whose team makes the keys](../operator-guide/model-gateway.md#a-gateway-whose-team-makes-the-keys) does not say it, so none is offered there: choose an AI model.

### After a run

After a run that asked for at least 5 hosts or repositories, a model judges whether that was ordinary for the task: the one after a tool call, or else the AI model before it, or else the decision model.

!!! warning "A second look, not a guarantee"

    A model can be wrong, and a text that misleads the agent may mislead the model too. A tool that must never run without a person belongs on **Needs approval**, where no model decides.

**What it costs and who reads what.** The company key pays, under its budget. The provider of a chosen model gets the agent's instructions, the conversation's messages, and the call with everything it would send: choose models you trust with them. A conversation above **Standard** is only shown to a model [whose hosting its level allows](security-levels.md); another one counts as a model that gives no answer.

A check that flagged a call, or got no answer, is an entry of the audit log, `run_review.checked`, with the agent, the tool, what flagged it, the model and the verdict, never the reason. A call that every check found ordinary leaves no entry of its own beside its `tool.called`. The page shows when a model last gave no answer, and why. Each change of the settings is `run_review.settings_changed`.

## What a finding shows

The list shows the newest findings first, under **Open**, **Confirmed** and **Not a problem**: the agent, the rule, how serious it is, and when the run ended. The filter button narrows it by how serious a finding is, by agent and by rule. The address of the page keeps the filters.

Choose a finding to open it:

| Part | What it shows |
|---|---|
| The first line | How serious it is, and what the rule looks for. Once it is decided, who decided it, when, and their note |
| **The run** | The conversation and its run, the trigger that started it or that a person did, and the agent, whose page lets you pause it or change what it may use |
| **What the rule saw** | What the rule counted: how many tools, which ones, which hosts, the agent's usual number, and when |
| **In the audit log** | The entries the finding rests on. Each opens here; **Every entry of this run** shows the audit log filtered to the run |
| **About the rule** | Folded: its id and version, its limits, and when the finding was made |

A finding holds ids, names of tools, hosts and counts. It never holds what a message said, what a tool was called with, or what it returned.

A finding does not let you read a conversation you could not read before. The conversation is a link only when you may open it. An Admin sees another member's personal conversation as an id, as the audit log shows it; the Owner can open it, and that read is recorded and shown to the person.

## Triage a finding

1. Open the finding, and read what the rule saw and the entries under it.
2. At its foot, choose **Confirm** when the run did something it should not have, or **Not a problem** when it was the agent's ordinary work.
3. Add a **Note** if it helps the next reader: up to 500 characters. Do not write a person's name where an id will do.
4. Choose **Confirm** or **Not a problem** again.

A high finding leaves every Owner's and Admin's inbox once it has a status. Choose **Open it again**, and it is there again.

The finding records who decided it and when. **Change the note** keeps the decision. Each change is an entry of the audit log, `run_finding.status_changed`, with the former and the new status. The note stays on the finding and is not in the audit log.

What you do about a confirmed finding is yours to decide: [pause the agent or the trigger](kill-switches.md), change the agent's tools from **Allow** to **Ask**, or talk to its owner.

## Check the past with a rule

When the review starts in your company, it looks at the runs that end from then on. To check earlier runs, or to apply a rule that a new version of Tinfirm brought:

1. On the **Findings** tab, open **What is checked**, and choose **Run a rule over past runs**.
2. Pick the **Rule** and the time: the last 30, 90 or 365 days.
3. Choose **Check them**.

Tinfirm evaluates the rule for every run that ended in that time, in the background, a little at a time, so that the runs ending now are reviewed first. The two latest checks stand under the row, each with how far it is, the runs checked and the findings raised; **Earlier** holds the others. One runs at a time in a company; **Stop** ends one that waits or runs, and keeps the findings it raised.

A past run is judged against what its agent had done before that run, not since. A run that already has a finding of the rule keeps it.

## Runs that could not be reviewed

If the check of a run fails, Tinfirm tries it again at its next look. After three failures it gives that run up and goes on, so that one run never holds up the others. The **Findings** tab then says how many runs could not be reviewed. They have no findings; run a rule over their period to check them again. A check of past runs that gave up on some says how many.

## What is kept

Findings are kept as the audit log is: retention does not remove them, because they hold no content. Each finding keeps its own facts, so it stays readable after the run's transcript was removed.

When an Owner [erases a person's content](retention.md), the notes on the findings of the conversations the erasure reaches are cleared: the person's own, and those of others they took part in. The findings stay, with their ids, facts, status and who set it, and the erasure's answer says so.

A run has at most one finding of a rule. Each new finding is also an entry of the audit log, `run_finding.opened`.

## After the licence ends

The findings you have stay stored. No new run is reviewed, no call is checked, and the page is not shown, until a licence that includes the review is in force again. The review then goes on from where it stopped.
