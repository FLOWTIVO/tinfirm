import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideExternalLink } from '@ng-icons/lucide';
import type { Conversation } from '../../../api/generated/models';
import { ChatPlace } from '../../../shared/chat/chat-place';
import { ClientBadge } from '../../../shared/client-badge';
import { initials } from '../../../shared/forms';
import { SecurityLevelChip } from '../../../shared/security-level-chip';
import { ShadowBadge } from '../../../shared/shadow-badge';

/**
 * What a conversation is, at the top of its details (plan §4.1): the agent (its tile and a link)
 * and whose it is when it is not the reader's, its key and branch in mono, then what else is true
 * of it: the subject (its key, linking to the issue), shadow mode, where a chat holds it
 * (`app-chat-place`, package 5), whether an AI client started it (`app-client-badge`, package 6),
 * and its security level when above Standard (ADR-0131: only a model whose hosting meets it takes
 * its turns, and an AI client reads none of its content).
 */
@Component({
  selector: 'app-conversation-meta',
  imports: [RouterLink, NgIcon, ChatPlace, ClientBadge, SecurityLevelChip, ShadowBadge],
  providers: [provideIcons({ lucideExternalLink })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 items-start gap-3', 'data-testid': 'conversation-meta' },
  template: `
    @let c = conversation();
    <span
      class="bg-primary text-primary-foreground inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] text-[0.8125rem] font-bold"
      aria-hidden="true"
      >{{ agentInitials() }}</span
    >
    <div class="text-muted-foreground flex min-w-0 flex-1 flex-col gap-0.5 text-[0.8125rem]">
      <p class="leading-5">
        <a
          class="text-foreground decoration-input hover:decoration-primary focus-visible:ring-ring/50 rounded-sm text-[0.9375rem] font-semibold underline decoration-1 underline-offset-[3px] outline-none focus-visible:ring-3"
          data-testid="conversation-agent"
          [routerLink]="['/c', companyId(), 'agents', c.agentId]"
          >{{ c.agentName }}</a
        >
        @if (!mine() && c.personName) {
          <span data-testid="conversation-person"
            >for <span class="text-foreground">{{ c.personName }}</span></span
          >
        }
      </p>
      <p class="font-mono text-xs break-all" data-testid="conversation-key">
        {{ c.key }}
        @if (c.branch) {
          · {{ c.branch }}
        }
      </p>
      <div class="flex flex-wrap items-center gap-1.5 pt-1.5 empty:hidden">
        @if (c.subject; as s) {
          @if (s.url) {
            <a
              class="bg-card text-foreground hover:bg-accent focus-visible:ring-ring/50 inline-flex h-7 items-center gap-1 rounded-full border px-2.5 font-mono text-xs outline-none focus-visible:ring-3 max-lg:h-9 max-lg:px-3.5"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="conversation-subject"
              [href]="s.url"
              [title]="s.title ?? s.key"
              >{{ s.key }}<ng-icon name="lucideExternalLink" size="12" aria-hidden="true" /><span
                class="sr-only"
              >
                (opens in a new tab)</span
              ></a
            >
          } @else {
            <span
              class="bg-card text-foreground inline-flex h-7 items-center rounded-full border px-2.5 font-mono text-xs"
              data-testid="conversation-subject"
              [title]="s.title ?? s.key"
              >{{ s.key }}</span
            >
          }
        }
        @if (c.shadow) {
          <app-shadow-badge [test]="!!c.test" />
        }
        <app-chat-place [conversation]="c" />
        <app-client-badge [origin]="c.origin" />
        <app-security-level-chip [level]="c.securityLevel" />
      </div>
    </div>
  `,
})
export class ConversationMeta {
  readonly conversation = input.required<Conversation>();
  readonly companyId = input.required<string>();
  /** The reader is the conversation's person: it does not say whose it is. */
  readonly mine = input(false);

  protected readonly agentInitials = computed(() => initials(this.conversation().agentName));
}
