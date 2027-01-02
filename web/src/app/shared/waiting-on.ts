import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { ConversationSummary, ConversationWaitingOn } from '../api/generated/models';
import { stoppedAtTimeLimit } from './run-status';
import { formatAbsolute } from './time';

/**
 * What a conversation waits on, as `Conversation.waitingOn` and `waitingReason` say it, with the
 * latest turn's failure class, which tells a turn stopped at its time limit from a failed one.
 */
export type Waiting = Pick<ConversationSummary, 'waitingOn' | 'waitingReason' | 'waitingSince'> &
  Partial<Pick<ConversationSummary, 'failureClass'>>;

export type WaitingTone = 'human' | 'agent' | 'destructive' | 'muted';

/** Who a conversation waits on, as a filter offers it. */
export const WAITING_ON_FILTER_LABELS: Record<ConversationWaitingOn, string> = {
  PERSON: 'Needs a person',
  AGENT: 'Working',
  RUNNER: 'Waiting for a runner',
  NONE: 'Waiting on nobody',
};

/** `waitingReason` of a conversation waiting on its person, after "Needs you ·". */
const PERSON_REASONS: Record<string, string> = {
  QUESTION: 'Question',
  APPROVAL: 'Approval',
  REVIEW: 'Review',
  ACCOUNT: 'Account',
};

/** `waitingReason` of a conversation waiting on a runner: the queued run's reason, in short. */
const RUNNER_REASONS: Record<string, string> = {
  QUEUED: 'Queued',
  AGENT_PAUSED: 'Agent paused',
  ACCOUNT_REQUIRED: 'Account needed',
  BUDGET_SPENT: 'Budget spent',
  KEY_ERROR: 'Budget unavailable',
  NO_MODEL_KEY: 'No model key',
  HOST_OFFLINE: 'Host offline',
  MODEL_ACCESS_UNAVAILABLE: 'Nobody can pay',
  NO_HOST_FOR_CREDENTIALS: 'No host may run it',
  NO_RUNNER_HOST: 'No runner host',
  NO_HOST_OF_LEVEL: 'No host of its level',
  RUNNER_HOST_OFFLINE: 'Host offline',
  RUNNER_HOST_DRAINING: 'Host restarting',
  RUNNER_HOST_UNHEALTHY: 'Host takes no runs',
  CREDENTIAL_POOL_FULL: 'Subscription busy',
  RUNNER_HOST_FULL: 'Host busy',
  NO_HOST_FOR_SKILLS: 'No host for its skills',
  NO_HOST_FOR_APP_TOKENS: 'No host for its GitHub App',
  RETRY_SCHEDULED: 'Retrying soon',
};

/** A last turn that failed; one stopped at its time limit is no failure in words. */
export function failedBadge(failureClass: string | null | undefined): {
  label: string;
  tone: WaitingTone;
} {
  return stoppedAtTimeLimit(failureClass)
    ? { label: 'Stopped · Time limit', tone: 'muted' }
    : { label: 'Turn failed', tone: 'destructive' };
}

/**
 * The badge's words and tone. Orange only for the person who must act (DESIGN.md, the scarce
 * orange rule): their question, approval or account. A failed turn is destructive, one stopped at
 * its time limit neutral (it goes on with Retry); the agent at work is green; a runner, a budget
 * or an admin to wait for stays neutral. `mine` is false when
 * the reader is not the conversation's person (the Owner reading it): it waits on them, not on
 * the reader, so it is neutral.
 */
export function waitingBadge(
  item: Waiting,
  mine = true,
  personName?: string | null,
): { label: string; tone: WaitingTone } | null {
  const reason = item.waitingReason ?? '';
  switch (item.waitingOn) {
    case 'PERSON': {
      if (reason === 'FAILED') return failedBadge(item.failureClass);
      const what = PERSON_REASONS[reason];
      const who = mine ? 'Needs you' : `Waits for ${personName ?? 'its person'}`;
      return { label: what ? `${who} · ${what}` : who, tone: mine ? 'human' : 'muted' };
    }
    case 'AGENT':
      return { label: 'Working', tone: 'agent' };
    case 'RUNNER': {
      const what = RUNNER_REASONS[reason];
      return { label: what ? `Waiting · ${what}` : 'Waiting for a runner', tone: 'muted' };
    }
    default:
      return null;
  }
}

const TONES: Record<WaitingTone, string> = {
  human: 'text-human',
  agent: 'text-primary',
  destructive: 'text-destructive',
  muted: 'text-muted-foreground',
};

/**
 * Who a conversation waits on, as the server says (`waitingOn`), as a dot and a word or two at the
 * start of a row's last line; nothing when nothing waits. To the reader who must act it says only
 * what is asked ("Question"): its colour and its place in the list say that it waits on them.
 */
@Component({
  selector: 'app-waiting-on',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (badge(); as b) {
      <span
        class="inline-flex max-w-full shrink-0 items-center gap-1.5 font-semibold whitespace-nowrap"
        data-testid="waiting-on"
        [class]="tones[b.tone]"
        [attr.data-waiting-on]="item().waitingOn"
        [attr.data-reason]="item().waitingReason ?? null"
        [title]="title()"
      >
        <span
          class="size-[7px] shrink-0 rounded-full bg-current"
          aria-hidden="true"
          [class.motion-safe:animate-pulse]="b.tone === 'agent'"
        ></span>
        @if (b.short) {
          <span class="sr-only">Needs you: </span>
        }
        <span class="truncate">{{ b.short ?? b.label }}</span>
      </span>
    }
  `,
})
export class WaitingOn {
  readonly item = input.required<Waiting>();
  /** Whether the reader is the conversation's person. */
  readonly mine = input(true);
  readonly personName = input<string | null>();

  protected readonly tones = TONES;
  protected readonly badge = computed(() => {
    const badge = waitingBadge(this.item(), this.mine(), this.personName());
    const short = PERSON_REASONS[this.item().waitingReason ?? ''];
    return badge && { ...badge, short: badge.tone === 'human' ? short : undefined };
  });
  protected readonly title = computed(() => {
    const since = this.item().waitingSince;
    return since ? `Since ${formatAbsolute(since)}` : '';
  });
}
