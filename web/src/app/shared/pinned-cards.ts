import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import type { ConversationBinding, Decision } from '../api/generated/models';
import { bindingCardText } from './binding-card';
import { decisionTitle } from './decision-card';
import { boundText } from './who-acts-who-pays-view';

/** An open card of a conversation that waits on its reader. */
export type PinnedItem =
  | {
      readonly kind: 'decision';
      readonly id: string;
      readonly since: string;
      readonly decision: Decision;
    }
  | {
      readonly kind: 'binding';
      readonly id: string;
      readonly since: string;
      readonly binding: ConversationBinding;
    };

/** Where a card stands in the thread, for the page to scroll to. */
export interface PinnedJump {
  readonly kind: PinnedItem['kind'];
  readonly id: string;
}

/**
 * The account a tool call runs as, from the conversation's bindings (plan §4.1): the bound
 * binding of the call's system, in the server's words ("Jira: your own account"); null when the
 * system is not bound yet.
 */
export function bindingTextFor(
  decision: Decision,
  bindings: readonly ConversationBinding[],
): string | null {
  const systemId = decision.subject?.systemId;
  if (!systemId) return null;
  const bound = bindings.find((b) => b.systemId === systemId && b.state === 'BOUND');
  return bound ? boundText(bound) : null;
}

/**
 * What waits on the reader, longest waiting first: the open decisions they decide (`mayDecide`,
 * the server's answer) and the waiting bindings they act on. A decision for someone else, and a
 * binding an admin must fix, stay where they were raised and are not pinned.
 */
export function pinnedItems(
  decisions: readonly Decision[],
  bindings: readonly ConversationBinding[],
  reader: { readonly agentName: string; readonly mine: boolean },
): PinnedItem[] {
  const items: PinnedItem[] = [];
  for (const decision of decisions) {
    if (decision.status === 'OPEN' && decision.mayDecide) {
      items.push({ kind: 'decision', id: decision.id, since: decision.createdAt, decision });
    }
  }
  for (const binding of bindings) {
    if (binding.state !== 'WAITING') continue;
    if (!bindingCardText(binding, { agentName: reader.agentName, mine: reader.mine })?.actionable) {
      continue;
    }
    items.push({ kind: 'binding', id: binding.id, since: binding.waitingSince ?? '', binding });
  }
  return items.sort((a, b) => a.since.localeCompare(b.since));
}

/** What waits, in its own words: the question, what the agent wants, the account to connect. */
function itemTitle(item: PinnedItem, agentName: string): string {
  if (item.kind === 'decision') {
    return item.decision.question || decisionTitle(item.decision);
  }
  return bindingCardText(item.binding, { agentName, mine: true })?.title ?? 'An account to connect';
}

/** What the button says the reader does with a card. */
function itemAction(item: PinnedItem): string {
  if (item.kind === 'binding') return 'Connect';
  if (item.decision.subject?.type === 'RESULT') return 'Review';
  return item.decision.kind === 'QUESTION' ? 'Answer' : 'Decide';
}

/**
 * What waits on the reader, while its card in the thread is out of view (plan §4.1, ADR-0145): one
 * line above the message box, "Needs you Should the saved address cover…", with the oldest card's
 * action ("Answer"), which asks the page for that card (`jump`). The cards are answered where they
 * were raised, so each stands on the page once. It renders nothing while nothing waits on the
 * reader; the conversation page hosts it and hides it while one of those cards is in view.
 *
 * Inputs: the conversation's `decisions` and `bindings` as `getConversation` answers them, the
 * agent's name, and `mine` (false for the Owner reading someone else's: nothing is pinned then).
 */
@Component({
  selector: 'app-pinned-cards',
  imports: [HlmButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @let all = items();
    @if (all[0]; as oldest) {
      <section
        class="bg-human-soft border-human/30 flex min-w-0 items-center gap-2.5 rounded-[14px] border py-1 ps-3.5 pe-1 text-sm"
        aria-label="Needs you"
        data-testid="pinned-cards"
      >
        <p class="min-w-0 flex-1 truncate">
          <strong class="text-human font-semibold">{{
            all.length === 1 ? 'Needs you' : all.length + ' need you'
          }}</strong>
          {{ title(oldest) }}
        </p>
        <button
          hlmBtn
          size="sm"
          type="button"
          class="shrink-0 rounded-full px-4 max-md:h-11"
          data-testid="pinned-act"
          (click)="jump.emit({ kind: oldest.kind, id: oldest.id })"
        >
          {{ action(oldest) }}
        </button>
      </section>
    }
  `,
})
export class PinnedCards {
  readonly decisions = input.required<readonly Decision[]>();
  readonly bindings = input<readonly ConversationBinding[]>([]);
  readonly agentName = input.required<string>();
  readonly mine = input(true);
  readonly jump = output<PinnedJump>();

  protected readonly items = computed(() =>
    this.mine()
      ? pinnedItems(this.decisions(), this.bindings(), {
          agentName: this.agentName(),
          mine: true,
        })
      : [],
  );

  protected title(item: PinnedItem): string {
    return itemTitle(item, this.agentName());
  }

  protected action(item: PinnedItem): string {
    return itemAction(item);
  }
}
