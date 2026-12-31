# ADR-0140: Triggers that hear each other, for a limited number of rounds

- Status: Accepted
- Date: 2026-12-30
- Decided by: the owner, who asked on 2026-12-30 for the features of a list whose seventh is this one: an option on a trigger to also hear the comments and pushes of other named triggers, a limit on rounds after which a person is asked, and a guide for the part that works today. They answered the points under "Confirmed by the owner" on 2026-12-31
- Edition: the core, in every edition
- Sources: [ADR-0043](0043-trigger-rules.md) and [ADR-0058](0058-authority-from-the-audience.md) (triggers, the record of Tinfirm's own writes, the chain of three), [PLATFORM.md](../PLATFORM.md) §8, [threat model](../threat-model.md) 7.9 and 8.14
- Changes: V115 (`trigger.hears`, `trigger.max_rounds`, `system_write.trigger_id`, `trigger_firing.heard_trigger_id`, the outcome `SKIPPED_ROUNDS`); `EventDetector`, `SubjectHandling` and `Firings` in the trigger module; `hears` on a trigger, the operation `continueTriggerRounds`, the inbox reason `ROUNDS_ENDED` and the problem code `ROUNDS_NOT_WAITING`; the web app's trigger editor, trigger page and inbox; [CONVENTIONS.md](../CONVENTIONS.md) §15.46

## Context

An agent that opens a change request can start a second agent that reviews it: a trigger on change requests, with *Made by Tinfirm*. The loop stops there. What Tinfirm writes raises no event, so that no agent wakes itself or another without end. The review's comment therefore does not wake the agent whose change it is about, and the commits that agent pushes do not wake the review. A person has to carry each answer across.

The rule is right for everyone who did not ask for a loop. It is in the way of the one who does.

## Decision

1. **A trigger names the triggers it also hears.** Up to five other triggers on a tracker, which its editor sees. Nothing is heard unless a trigger names it, and hearing goes one way: for a loop, each names the other. A trigger never hears itself.
2. **What is heard is what an agent says and does as its work:** its comments, the result of its turn that Tinfirm writes as a comment, and the commits of its turns. A status, a label or a close is not heard, and neither are Tinfirm's own notes on a subject: a failure, a question, an answer.
3. **It is heard as a person's would be.** *Commented on*, *mentioned* and *got new commits* fire the trigger when its events have them, under its own conditions. When a person did something in the same read, the person's event is the one that fires.
4. **A comment on a change request goes back to the conversation that opened it.** That conversation is on the issue it started from, so no event of the change request would reach it. A comment heard there is its next turn, whatever its trigger's events are. This is the half of the loop that no list of events could describe.
5. **The rounds are counted, for each trigger and each issue or change request:** how often other triggers woke it there since what a person did last fired it, or one of the triggers it hears. At the limit, 3 unless the trigger says otherwise and 10 at most, it stops and asks.
6. **Asking is an inbox item, a word in the conversation, and a button.** The author and the team see that it waits and where. **Let it go on**, on the trigger's page, gives the conversation what came last and starts the count again. A person who pushes, or comments where that fires one of them, does the same without the button. An item waits 30 days.
7. **Every other limit stays:** the firings an hour, the payer's budget, the chain of three, the gate. Another agent's comment never answers a question that an agent asked people.

## Confirmed by the owner

The owner answered each of these points on 2026-12-31; the quote in italics is the answer.

1. **Three rounds unless the trigger says otherwise.** A webhook's echo stops after three too. The alternative is one round, which asks after every fix. *"3 rounds".*
2. **Whoever may run the trigger lets it go on:** its author, its team and the admins. It costs what a run costs, and nothing more is reached. *"Yes, all of them".*

## Consequences

- Two agents can bring a change to where a person needs to look once. Each round is two turns that someone pays for, which is why the limit counts on one subject and not on one day.
- A review that says "nothing left to fix" wakes the author's agent once more, which then does nothing. The turn's request says so. An agent that does not comment when it has nothing to say saves the turn.
- A trigger that fires once per issue hears its own change request, and nothing else.
- What a comment says stays another agent's words, marked as such in the request, never a person's instruction.

## Not decided here

- Hearing a trigger of another source: a schedule's or a webhook's agent that comments on an issue.
- A person's comment on a change request as the next turn of the conversation that opened it. It would reach every trigger that opens change requests, without anyone choosing it.
- Loops inside a chat channel.
