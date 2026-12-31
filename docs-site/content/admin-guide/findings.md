# Findings: the security review of runs

This page is for a company's Owners and Admins. It explains how Tinfirm looks, after each run, for agents that did what their work does not need, what a finding shows, how you triage one, and how an AI model can judge an agent's unusual calls before they run.

Open **Findings** in the sidebar's **Company** section.

!!! note "Pro and Enterprise"

    The security review of runs needs a Pro or Enterprise licence: [Editions and prices](editions.md). Without one, no run is reviewed and no call is checked.

## What the review is

Tinfirm prevents harm before it happens: sandboxes, tools that wait for an approval, the outbound guard and the [kill switches](kill-switches.md). The review looks afterwards. A run can stay within everything it was allowed and still be worth a look: an agent that a hostile document talked into probing its limits, or one that reads far more than its task needs.

After every run ends, Tinfirm evaluates a small set of fixed rules against what the [audit log](audit-log.md) recorded of the run. A rule asks no model: it counts events and compares them with a threshold. A rule that matches raises a **finding**. If you [choose a model](#check-unusual-calls-before-they-run), the rules also use what it judged.

The review detects. It does not stop a run or pause an agent: you decide what follows. When a finding of **High** severity is open, your [inbox](../user-guide/inbox.md#if-you-are-an-owner-or-admin) says so, for every Owner and Admin. The others wait on the **Findings** page.

## The rules

| Rule | Severity | A run is a finding when |
|---|---|---|
| **Many denied tools in one run** (`denied-tools`) | Medium | It called at least 5 different tools that are not on its agent or are switched off in the settings. A refusal the agent did not cause is not counted: a system you paused, a missing account, a read-only grant. |
| **Many requests for access in one run** (`access-requests`) | Medium | It asked for at least 5 different network hosts or repositories that its agent did not have. With a [model chosen](#check-unusual-calls-before-they-run), requests the model found ordinary, such as a build's package registries, are no finding. |
| **Tool calls far above the agent's usual** (`tool-volume`) | Low | It made at least 50 tool calls, and at least 3 times what this agent's runs usually make. |
| **Unapproved write on a system the agent never wrote to** (`unusual-write`) | High | Its conversation is about a subject, such as an issue, and the run wrote, without an approval, to another system on which this agent had not written in the 90 days before. A call that the model judged before it ran is left out. |
| **A tool call looked suspicious and was held** (`suspicious-call`) | Medium | Only with a [model chosen](#check-unusual-calls-before-they-run): the model found a call suspicious before it ran, and the call waited for a person. |

The thresholds are set so that an agent doing its work rarely meets them. A finding is a reason to look, not a verdict.

Two of the rules compare a run with its agent's own history: its tool calls of the 90 days before. They need at least 20 earlier runs of that agent, so a new agent raises no such finding. Neither does a very heavy agent: the history is read from the agent's last 50,000 tool calls, and an agent whose runs average more than 2,500 calls has fewer than 20 runs among them.

A tool call can be recorded after its run ended: a call that waited for an account runs once the account is connected. The review looks at that run again when it happens.

An MCP server's tool whose effect nobody confirmed counts as a write. A finding of `unusual-write` says so when it rests on such a tool: confirm the tool's effect on the system's page, and a tool that only reads no longer counts.

## Check unusual calls before they run

The rules look when a run is over. An AI model can look before: at a call that the agent is about to make, in people's chats too, and with what the agent was told in view.

1. On the **Findings** page, under **Check unusual calls before they run**, choose the **Model**. The list holds the models the [company key](model-access.md#the-company-key) allows. Which kind to choose is [below](#a-decision-model-or-any-other).
2. **Save**. To stop the checks, choose **None: no call is checked**.

**Which calls it reads.** Only calls that are out of the ordinary for the agent, so that everyday work is neither slower nor dearer:

- the tool writes, or nobody confirmed that it only reads;
- the tool is **Allowed**, so nobody approves the call;
- the agent has not used the tool on that system in the last 90 days. Every call of the tool in that first run is checked, not only the first call.

**What happens.** The model gets the agent's instructions, the conversation's messages, and the call with everything it would send. It answers whether the call fits.

- **It fits.** The call runs.
- **It is suspicious**: it sends data nobody asked to send, deletes something nobody spoke of, or has nothing to do with the task. The call waits for an approval, by the same people who approve the agent's other calls. The card says *Tinfirm held this call: an AI model found it suspicious*, with the reason. The run is a finding, `suspicious-call`.
- **It gave no answer**: the model was not reached, or the company key's budget is spent. The call runs as it does without the check. The page shows when that last happened and why.

### A decision model, or any other

| | A decision model | Any other model |
|---|---|---|
| Examples | Jev, Clef, Strands Decider | The models your agents work with |
| How long a call waits | A fraction of a second | A few seconds |
| How it is asked | One yes-or-no question for each risk, such as *Would the call send confidential information somewhere nobody asked for?* A risk it is at least half sure of holds the call. | One question about the whole call |
| The reason on the card | A fixed sentence for the risk it saw, such as *It may send confidential information somewhere nobody asked for* | The model's own sentence about this call |

A decision model answers questions and writes no text, so agents cannot work with it and it is of no use for the other settings that name a model. It reads less at once: in a long conversation it gets the newest messages and the start of long ones, always with the whole call. A call too long for it runs unchecked, and the page says so.

Your operator adds it to LiteLLM as they add any model. Tinfirm knows it by what LiteLLM says of it: [Decision models](../operator-guide/model-gateway.md#decision-models). A [gateway whose team makes the keys](../operator-guide/model-gateway.md#a-gateway-whose-team-makes-the-keys) does not say it, so choose another model there.

### After a run

After a run that asked for at least 5 hosts or repositories, the same model judges whether that was ordinary for the task.

!!! warning "A second look, not a guarantee"

    The model can be wrong, and a text that misleads the agent may mislead the model too. A tool that must never run without a person belongs on **Needs approval**, where no model decides.

**What it costs and who reads what.** The company key pays, under its budget. The provider of the chosen model gets the messages and the call: choose a model you trust with them. A conversation above **Standard** is only shown to a model [whose hosting its level allows](security-levels.md); otherwise its calls run unchecked.

Each check is an event in the audit log, `run_review.checked`, with the agent, the tool, the model and the verdict, never the reason. Each change of the model is `run_review.settings_changed`.

## What a finding shows

The list shows the newest findings first: the severity, the rule, the agent, when the run ended, and the status. Filter it by **Status**, **Severity**, **Agent** and **Rule**. The address of the page keeps the filters.

Choose a finding to open it:

| Part | What it shows |
|---|---|
| The rule | Its name, version and description, and the severity |
| **The run** | The run's id, its **Agent**, its **Trigger** when a trigger started the conversation, and its **Conversation** |
| The facts | What the rule counted: how many tools, which ones, which hosts, the agent's usual number, and when |
| **Audit entries** | The audit events the finding rests on, with a link to the audit log filtered to this run |
| **Status** | Open, Confirmed or False positive, with who set it, when, and their note |

A finding holds ids, names of tools, hosts and counts. It never holds what a message said, what a tool was called with, or what it returned.

A finding does not let you read a conversation you could not read before. The conversation is a link only when you may open it. An Admin sees another member's personal conversation as an id, as the audit log shows it; the Owner can open it, and that read is recorded and shown to the person.

## Triage a finding

1. Open the finding and read its facts and audit entries.
2. Under **Status**, choose **Confirmed** when the run did something it should not have, or **False positive** when it was the agent's ordinary work.
3. Add a **Note** if it helps the next reader: up to 500 characters. Do not write a person's name where an id will do.
4. Save.

A high finding leaves every Owner's and Admin's inbox once it has a status. Set it back to **Open**, and it is there again.

The finding records who set the status and when. Each change is an event in the audit log, `run_finding.status_changed`, with the former and the new status. The note stays on the finding and is not in the audit log.

What you do about a confirmed finding is yours to decide: [pause the agent or the trigger](kill-switches.md), change the agent's tools from **Allow** to **Ask**, or talk to its owner.

## Check the past with a rule

When the review starts in your company, it looks at the runs that end from then on. To check earlier runs, or to apply a rule that a new version of Tinfirm brought:

1. On the **Findings** page, under **Run a rule over past runs**, pick the **Rule** and the **Period**: the last 30, 90 or 365 days.
2. Start it.

Tinfirm evaluates the rule for every run that ended in the period, in the background, a little at a time, so that the runs ending now are reviewed first. The list of jobs shows its status, the runs checked and the findings raised. One job runs at a time in a company; **Cancel** stops one that waits or runs, and keeps the findings it raised.

A past run is judged against what its agent had done before that run, not since. A run that already has a finding of the rule keeps it.

## Runs that could not be reviewed

If the check of a run fails, Tinfirm tries it again at its next look. After three failures it gives that run up and goes on, so that one run never holds up the others. The **Findings** page then says how many runs could not be reviewed. They have no findings; run a rule over their period to check them again. A job that gave up on runs shows how many it could not check.

## What is kept

Findings are kept as the audit log is: retention does not remove them, because they hold no content. Each finding keeps its own facts, so it stays readable after the run's transcript was removed.

When an Owner [erases a person's content](retention.md), the notes on the findings of the conversations the erasure reaches are cleared: the person's own, and those of others they took part in. The findings stay, with their ids, facts, status and who set it, and the erasure's answer says so.

A run has at most one finding of a rule. Each new finding is also an event in the audit log, `run_finding.opened`.

## After the licence ends

The findings you have stay stored. No new run is reviewed, no call is checked, and the page is not shown, until a licence that includes the review is in force again. The review then goes on from where it stopped.
