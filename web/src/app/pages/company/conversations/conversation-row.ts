import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideZap } from '@ng-icons/lucide';
import type { ConversationSummary } from '../../../api/generated/models';
import { initials } from '../../../shared/forms';
import { failureClassLabel, formatCost, formatTokens } from '../../../shared/run-status';
import { ShadowBadge } from '../../../shared/shadow-badge';
import { Time } from '../../../shared/time';
import { failedBadge, WaitingOn } from '../../../shared/waiting-on';
import { plural } from '../../../shared/words';
import { conversationTitle, endedLabel } from './conversation-labels';
import { tokenBreakdown, tokenTotal } from './conversation-view';

/**
 * A conversation in the list (ADR-0145): its agent and what it is about, its title, and one line
 * that says whom it waits on and what was said last. The whole row opens it. In a narrow list (a
 * phone, the column beside a conversation) these are three lines; in a wide one the agent and the
 * time, with what it cost, have columns of their own. What else there is to know is in the
 * conversation's Details.
 */
@Component({
  selector: 'app-conversation-row',
  imports: [RouterLink, NgIcon, ShadowBadge, Time, WaitingOn],
  providers: [provideIcons({ lucideZap })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      "hover:bg-accent/50 has-focus-visible:bg-accent/50 relative grid grid-cols-[2.25rem_minmax(0,1fr)_auto] gap-x-3 px-4 py-3 text-[0.8125rem] leading-[1.125rem] transition-colors [grid-template-areas:'tile_about_time'_'tile_title_title'_'tile_last_last'] @2xl:grid-cols-[2.25rem_minmax(0,1fr)_13rem_6rem] @2xl:items-center @2xl:gap-x-3.5 @2xl:px-5 @2xl:[grid-template-areas:'tile_title_about_time'_'tile_last_about_time']",
    'data-testid': 'conversation',
    '[class.bg-accent]': 'selected()',
    '[attr.data-conversation-id]': 'conversation().id',
    '[attr.data-state]': 'conversation().state',
  },
  template: `
    @let c = conversation();
    @let ended = c.state === 'ENDED';
    <span
      class="flex size-9 items-center justify-center self-start rounded-[10px] text-[0.8125rem] font-bold [grid-area:tile]"
      aria-hidden="true"
      [class]="ended ? 'bg-muted text-muted-foreground' : 'bg-primary text-primary-foreground'"
      >{{ tile() }}</span
    >
    <p
      class="text-muted-foreground flex min-w-0 items-center gap-1.5 [grid-area:about] @2xl:flex-wrap @2xl:gap-y-0.5"
    >
      <span class="truncate">{{ c.agentName }}</span>
      @if (c.trigger; as t) {
        <ng-icon
          name="lucideZap"
          size="12"
          class="shrink-0"
          data-testid="conversation-trigger"
          role="img"
          [title]="'Started by the trigger ' + t.name"
          [attr.aria-label]="'started by the trigger ' + t.name"
        />
      }
      @if (person(); as name) {
        <span aria-hidden="true">·</span>
        <span class="truncate" data-testid="conversation-person">{{ name }}</span>
      }
      @if (c.subject; as s) {
        <span class="@2xl:hidden" aria-hidden="true">·</span>
        <span class="sr-only">about</span>
        <span
          class="truncate font-mono text-xs @2xl:w-full"
          data-testid="conversation-subject"
          [title]="s.title ?? ''"
          >{{ s.key }}</span
        >
      }
      @if (c.shadow) {
        <app-shadow-badge />
      }
    </p>
    <div class="text-muted-foreground flex flex-col items-end whitespace-nowrap [grid-area:time]">
      <app-time mode="short" [value]="since()" />
      @if (spent(); as s) {
        <span
          class="hidden font-mono text-xs tabular-nums @2xl:inline"
          [title]="s.title"
          [attr.data-testid]="s.testId"
          >{{ s.text }}</span
        >
      }
    </div>
    <a
      class="focus-visible:after:ring-ring/50 min-w-0 text-[0.9375rem] leading-5 font-semibold break-words outline-none [grid-area:title] after:absolute after:inset-0 focus-visible:after:ring-3 focus-visible:after:ring-inset"
      data-testid="conversation-link"
      queryParamsHandling="preserve"
      [class.text-muted-foreground]="ended"
      [class]="selectable() ? 'line-clamp-1' : 'line-clamp-2 @2xl:line-clamp-1'"
      [attr.aria-current]="selected() ? 'page' : null"
      [routerLink]="['/c', companyId(), 'conversations', c.id]"
      >{{ title() }}</a
    >
    <p
      class="text-muted-foreground mt-0.5 flex min-w-0 items-center gap-1.5 [grid-area:last] empty:hidden"
    >
      @if (ended) {
        <span
          class="shrink-0 font-semibold"
          data-testid="conversation-ended"
          [class.text-destructive]="endedState().tone === 'destructive'"
          >{{ endedState().label }}</span
        >
      } @else {
        <app-waiting-on [item]="c" [mine]="mine()" [personName]="personName()" />
      }
      @if (lastLine(); as line) {
        <span class="truncate" data-testid="conversation-last">{{ line }}</span>
      }
    </p>
  `,
})
export class ConversationRow {
  readonly conversation = input.required<ConversationSummary>();
  readonly companyId = input.required<string>();
  /** It waits on the reader when it waits on its person. */
  readonly mine = input(true);
  /** "Everyone's": the row says whose it is. */
  readonly everyone = input(false);
  /** The list stands beside a conversation: one line of each title, and the open one marked. */
  readonly selectable = input(false);
  readonly selected = input(false);

  protected readonly title = computed(() => conversationTitle(this.conversation()));
  protected readonly tile = computed(() => initials(this.conversation().agentName));
  /**
   * Its last turn failed and the trigger's next firing ended it: nobody saw to it, so the row still
   * says so, where a list of a schedule's runs is read for how each of them went.
   */
  private readonly leftFailed = computed(() => {
    const c = this.conversation();
    return c.endedReason === 'SUPERSEDED' && c.turnStatus === 'FAILED';
  });
  protected readonly endedState = computed(() => {
    const c = this.conversation();
    return this.leftFailed()
      ? failedBadge(c.failureClass)
      : { label: endedLabel(c.endedReason), tone: 'muted' };
  });
  /** The conversation's person, or a trigger's author. */
  protected readonly personName = computed(() => {
    const c = this.conversation();
    return c.personName ?? c.trigger?.authorName ?? null;
  });
  protected readonly person = computed(() => (this.everyone() ? this.personName() : null));

  /** Since when it waits on a person, else its newest turn. */
  protected readonly since = computed(() => {
    const c = this.conversation();
    const waiting = c.waitingOn === 'PERSON' ? c.waitingSince : null;
    return waiting ?? c.lastTurnAt ?? c.updatedAt;
  });

  /** What was said last; of a turn that failed, why. */
  protected readonly lastLine = computed(() => {
    const c = this.conversation();
    const failed = this.leftFailed() || (c.state === 'OPEN' && c.waitingReason === 'FAILED');
    if (failed && c.failureClass) return failureClassLabel(c.failureClass);
    const line = c.lastLine;
    if (!line) return null;
    // A trigger's messages are of whoever wrote on the issue or in the chat.
    return line.kind === 'MESSAGE' && this.mine() && c.personPrincipalId
      ? `You: ${line.text}`
      : line.text;
  });

  /** What its settled turns cost, or the tokens of those that cost nothing; the rest as a title. */
  protected readonly spent = computed(() => {
    const c = this.conversation();
    const total = c.tokens ? tokenTotal(c.tokens) : 0;
    const title = [plural(c.turnCount, 'turn'), c.tokens && total ? tokenBreakdown(c.tokens) : null]
      .filter(Boolean)
      .join(' · ');
    if (c.costUsd) {
      return { text: formatCost(c.costUsd), title, testId: 'conversation-cost' };
    }
    return total
      ? { text: `${formatTokens(total)} tokens`, title, testId: 'conversation-tokens' }
      : null;
  });
}
