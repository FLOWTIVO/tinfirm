import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  resource,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { Api } from '../../../api/generated/api';
import { getAssistant } from '../../../api/generated/functions';
import { CurrentCompany } from '../../../core/current-company';
import { ErrorState } from '../../../shared/error-state';

/**
 * The first message that asks the Setup assistant to review a run (ADR-0130): the person reads it,
 * may add what they want improved, and starts it.
 */
export function reviewMessage(runId: string): string {
  return `Review the run ${runId} and suggest how to improve its agent or trigger.`;
}

/**
 * `assistant` (ADR-0127), where links to the Setup assistant lead: opens a new conversation with the
 * company's Setup assistant, or says why it cannot: its admins switched it off, the cap is 0, or
 * Tinfirm has not made it yet. With `?review=<runId>` (a run's page), the conversation starts with
 * a message that asks it to review that run (ADR-0130).
 */
@Component({
  selector: 'app-assistant-entry',
  imports: [RouterLink, HlmButton, HlmEmptyImports, HlmSkeleton, ErrorState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-testid': 'assistant-entry' },
  template: `
    @if (settings.error()) {
      <app-error-state
        [error]="settings.error()"
        heading="Couldn’t open the Setup assistant"
        (retry)="settings.reload()"
      />
    } @else if (unavailable(); as why) {
      <div hlmEmpty class="min-h-[50svh]">
        <div hlmEmptyHeader>
          <h1 hlmEmptyTitle class="text-base">The Setup assistant is not available</h1>
          <p hlmEmptyDescription data-testid="assistant-unavailable">{{ why }}</p>
        </div>
        <div hlmEmptyContent>
          <a hlmBtn variant="outline" [routerLink]="['/c', companyId(), 'agents']">Agents</a>
        </div>
      </div>
    } @else {
      <hlm-skeleton class="h-40 w-full rounded-xl" aria-busy="true" />
    }
  `,
})
export class AssistantEntry {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly current = inject(CurrentCompany);

  /** From the query (`?review=<runId>`): the run to ask about. */
  readonly review = input<string | undefined>();

  protected readonly companyId = computed(() => this.current.id() ?? '');

  protected readonly settings = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getAssistant, { companyId }),
  });

  /** Why no conversation can start with it now; null while it can. */
  protected readonly unavailable = computed(() => {
    if (!this.settings.hasValue()) return null;
    const settings = this.settings.value();
    if (!settings) return null;
    if (settings.state === 'OFF') return 'Your company’s admins switched it off.';
    if (settings.state === 'NO_AGENT' || !settings.agentId) {
      return 'Tinfirm is still making it for your company. Try again in a few minutes.';
    }
    if (settings.dailyCapUsd === 0) return 'Your company’s admins set its daily cap to 0.';
    return null;
  });

  constructor() {
    effect(() => {
      const settings = this.settings.hasValue() ? this.settings.value() : undefined;
      const companyId = this.current.id();
      if (!settings?.agentId || !companyId || this.unavailable() !== null) return;
      const runId = this.review();
      void this.router.navigate(['/c', companyId, 'conversations', 'new'], {
        queryParams: {
          agentId: settings.agentId,
          ...(runId ? { prompt: reviewMessage(runId) } : {}),
        },
        replaceUrl: true,
      });
    });
  }
}
