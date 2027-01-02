import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideExternalLink, lucideGitPullRequest } from '@ng-icons/lucide';
import type { Output, Run } from '../../../api/generated/models';
import { Markdown } from '../../../shared/markdown';
import { changeRequestLabel, isRunActive } from '../../../shared/run-status';
import { CHANGE_REQUEST_STATES } from '../conversations/conversation-outputs';

/**
 * What a run ended with (ADR-0146), above its steps: the agent's own words (its `finish` call, else
 * its summary), the change requests it opened, and what it left for a person.
 */
@Component({
  selector: 'app-run-result',
  imports: [Markdown, NgIcon, RouterLink],
  providers: [provideIcons({ lucideExternalLink, lucideGitPullRequest })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (words(); as w) {
      <section
        class="flex flex-col gap-2.5 rounded-[14px] p-3.5 text-sm leading-normal"
        aria-labelledby="run-result-title"
        data-testid="run-result"
        [class]="w.blocked ? 'bg-human-soft' : 'bg-primary/10'"
        [attr.data-outcome]="w.outcome"
      >
        <h2 id="run-result-title" class="text-[0.9375rem] leading-[1.3125rem] font-bold">
          {{ w.heading }}
        </h2>
        <app-markdown [text]="w.text" />
        @for (o of requests(); track o.id) {
          <a
            class="bg-card hover:bg-accent focus-visible:ring-ring/50 flex min-h-12 items-center gap-3 rounded-xl border px-3.5 py-2 outline-none focus-visible:ring-3"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="run-change-request"
            [href]="o.url"
          >
            <ng-icon
              name="lucideGitPullRequest"
              class="text-primary shrink-0 text-lg"
              aria-hidden="true"
            />
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate font-mono text-[0.8125rem] leading-[1.125rem] font-semibold">{{
                o.label
              }}</span>
              <span class="text-muted-foreground truncate text-xs">{{ o.title }}</span>
            </span>
            @if (o.state; as state) {
              <span class="shrink-0 text-xs font-semibold" [class]="state.tone">{{
                state.label
              }}</span>
            }
            <ng-icon
              name="lucideExternalLink"
              class="text-muted-foreground shrink-0"
              aria-hidden="true"
            />
            <span class="sr-only">(opens in a new tab)</span>
          </a>
        }
        @if (w.questions.length > 0) {
          <div data-testid="run-result-open-questions">
            <h3 class="pb-1 text-[0.8125rem] leading-[1.125rem] font-semibold">It asks</h3>
            <ul class="list-disc space-y-0.5 ps-5">
              @for (question of w.questions; track $index) {
                <li class="break-words">{{ question }}</li>
              }
            </ul>
            @if (w.blocked) {
              <p class="text-muted-foreground pt-1.5 text-[0.8125rem]">
                Answer in
                <a
                  class="text-foreground underline underline-offset-2"
                  [routerLink]="['/c', companyId(), 'conversations', run().conversationId]"
                  >the conversation</a
                >.
              </p>
            }
          </div>
        }
        @if (w.next.length > 0) {
          <div data-testid="run-result-next-steps">
            <h3 class="pb-1 text-[0.8125rem] leading-[1.125rem] font-semibold">Left for you</h3>
            <ul class="list-disc space-y-0.5 ps-5">
              @for (step of w.next; track $index) {
                <li class="break-words">{{ step }}</li>
              }
            </ul>
          </div>
        }
      </section>
    }
  `,
})
export class RunResult {
  readonly run = input.required<Run>();
  readonly companyId = input.required<string>();
  /** What its conversation produced; the run's own are picked from it. */
  readonly outputs = input<readonly Output[]>([]);

  protected readonly words = computed(() => {
    const run = this.run();
    if (isRunActive(run.status)) return null;
    const result = run.result;
    const text = result?.summary ?? run.summary;
    if (!text) return null;
    const blocked = result?.outcome === 'BLOCKED';
    return {
      outcome: result?.outcome ?? null,
      blocked,
      heading: blocked ? 'It can’t go on without you' : 'What came of it',
      text,
      questions: result?.openQuestions ?? [],
      next: result?.nextSteps ?? [],
    };
  });

  protected readonly requests = computed(() =>
    this.outputs().flatMap((o) =>
      o.kind === 'CHANGE_REQUEST' && o.runId === this.run().id && o.url
        ? [
            {
              id: o.id,
              url: o.url,
              label: changeRequestLabel(o.url),
              title: o.title,
              state: o.changeRequestState ? CHANGE_REQUEST_STATES[o.changeRequestState] : null,
            },
          ]
        : [],
    ),
  );
}
