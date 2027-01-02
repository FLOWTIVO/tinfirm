import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { CurrentCompany } from '../../../core/current-company';
import { LicenceState } from '../../../core/licence';
import { THING } from '../../../shared/place/thing-page';
import { CallChecks } from './call-checks';
import { PastRuns } from './past-runs';

/**
 * What the security review checks (ADR-0125, ADR-0142), behind the findings: each tool call before
 * and after it runs, and past runs against a rule. Every run is checked against every rule when it
 * ends, which needs no setting.
 */
@Component({
  selector: 'app-finding-checks',
  imports: [CallChecks, PastRuns, THING],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    <app-thing-page
      heading="What is checked"
      backLabel="the findings"
      [back]="['/c', companyId(), 'findings']"
      [keepQuery]="false"
    >
      <div class="mx-auto flex w-full max-w-[42.5rem] flex-col gap-5.5 p-4 md:px-5 md:py-5">
        @if (licensed()) {
          <p class="text-muted-foreground text-sm text-pretty">
            Every run is checked when it ends. These checks look at single tool calls that nobody
            approves, and at runs from before.
          </p>
          <app-call-checks />
          <app-past-runs [asked]="past() !== undefined" />
        } @else {
          <p class="text-muted-foreground text-sm" data-testid="findings-edition">
            Findings need a Pro licence.
          </p>
        }
      </div>
    </app-thing-page>
  `,
})
export class FindingChecks {
  protected readonly companyId = inject(CurrentCompany).id;
  private readonly licence = inject(LicenceState);
  protected readonly licensed = computed(() => this.licence.has('RUN_REVIEW'));

  /** From the query: the past runs are what the reader came for. */
  readonly past = input<string>();
}
