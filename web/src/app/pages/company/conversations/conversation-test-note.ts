import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideColumns2, lucideFlaskConical } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import type { Conversation } from '../../../api/generated/models';
import { testedText } from '../agents/agent-test-view';

/**
 * What a test's conversation is (ADR-0138, `Conversation.test`): the case it repeats, what of the
 * agent it ran, and what started it, which stands in the case and is no message of this thread.
 * Its tester gets the way to the comparison with the old result.
 */
@Component({
  selector: 'app-conversation-test-note',
  imports: [RouterLink, NgIcon, HlmButton],
  providers: [provideIcons({ lucideColumns2, lucideFlaskConical })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @let c = conversation();
    @if (c.test; as t) {
      <section
        class="bg-card flex min-w-0 flex-col gap-3 rounded-xl border border-dashed px-4 py-3 text-sm"
        aria-labelledby="test-note-title"
        data-testid="conversation-test"
      >
        <div class="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div class="flex min-w-0 flex-[1_1_20rem] items-start gap-2.5">
            <ng-icon
              name="lucideFlaskConical"
              class="text-muted-foreground mt-0.5 shrink-0"
              aria-hidden="true"
            />
            <div class="flex min-w-0 flex-col gap-0.5">
              <h2 class="font-semibold break-words" id="test-note-title">
                @if (t.caseName) {
                  A test of {{ c.agentName }}: {{ t.caseName }}
                } @else {
                  A test of {{ c.agentName }}, whose test case was deleted
                }
              </h2>
              <p class="text-muted-foreground text-pretty">
                {{ ran() }}. It runs one turn and writes nothing outside Tinfirm; it takes answers
                to {{ c.agentName }}’s questions, and no other message.
              </p>
            </div>
          </div>
          @if (mine() && t.caseId) {
            <a
              hlmBtn
              variant="outline"
              size="sm"
              class="max-sm:h-11"
              data-testid="compare-test"
              [routerLink]="['/c', companyId(), 'agents', c.agentId, 'tests']"
              [queryParams]="{ testId: c.id }"
            >
              <ng-icon name="lucideColumns2" aria-hidden="true" />
              Compare with the old result
            </a>
          }
        </div>
        @if (t.request) {
          <div class="bg-muted flex min-w-0 flex-col gap-1 rounded-lg px-3 py-2.5">
            <h3 class="text-muted-foreground text-xs font-semibold">What started it</h3>
            <p
              class="max-h-48 overflow-y-auto break-words whitespace-pre-wrap"
              tabindex="0"
              data-testid="test-request"
              [textContent]="t.request"
            ></p>
          </div>
        }
      </section>
    }
  `,
})
export class ConversationTestNote {
  readonly conversation = input.required<Conversation>();
  readonly companyId = input.required<string>();
  /** The reader ran it: the comparison is theirs alone. */
  readonly mine = input(false);

  protected readonly ran = computed(() => {
    const test = this.conversation().test;
    return test ? testedText(test.agentVersion, test.changed) : '';
  });
}
