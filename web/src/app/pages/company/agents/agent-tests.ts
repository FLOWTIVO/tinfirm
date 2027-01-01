import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
} from '@angular/core';
import { Api } from '../../../api/generated/api';
import { getAgent } from '../../../api/generated/functions';
import { toProblem } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { canEditAgent } from '../../../core/permissions';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Notice } from '../../../shared/place/notice';
import { THING } from '../../../shared/place/thing-page';
import { NotFound } from '../../not-found';
import { AgentTestCases } from './agent-test-cases';

/**
 * The test cases of an agent, `agents/:agentId/tests` (ADR-0138), for whoever edits it: how past
 * conversations began and requests written here, run on the agent as it is saved. A change is
 * tried from the editor before it is saved. `?caseId=` opens a case, `?testId=` a test, where the
 * test's conversation links.
 */
@Component({
  selector: 'app-agent-tests',
  imports: [AgentTestCases, ErrorState, ListSkeleton, NotFound, Notice, ...THING],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id();
    @if (notFound()) {
      <app-not-found />
    } @else if (companyId && editable() && agent(); as a) {
      <app-agent-test-cases
        [companyId]="companyId"
        [agentId]="a.id"
        [agentName]="a.name"
        [version]="a.version"
        [here]="['/c', companyId, 'agents', a.id, 'tests']"
        [back]="['/c', companyId, 'agents', a.id]"
        [backLabel]="a.name"
        [caseId]="caseId()"
        [testId]="testId()"
      />
    } @else {
      <app-thing-page
        heading="Test cases"
        [back]="['/c', companyId, 'agents', agentId()]"
        [backLabel]="agent()?.name ?? 'the agent'"
        [keepQuery]="false"
      >
        @if (agent()) {
          <app-notice class="m-4" heading="You cannot test this agent" data-testid="not-editable">
            Only its owner and the company’s admins read its test cases and run them.
          </app-notice>
        } @else if (agentRes.error()) {
          <app-error-state
            class="block p-4"
            [error]="agentRes.error()"
            heading="Couldn't load this agent"
            (retry)="agentRes.reload()"
          />
        } @else {
          <app-list-skeleton class="block p-4" [rows]="4" />
        }
      </app-thing-page>
    }
  `,
})
export class AgentTests {
  private readonly api = inject(Api);
  protected readonly current = inject(CurrentCompany);

  readonly agentId = input.required<string>();
  /** `?caseId=`: the case that is open. */
  readonly caseId = input<string | undefined>(undefined);
  /** `?testId=`: the test whose comparison opens. */
  readonly testId = input<string | undefined>(undefined);

  protected readonly agentRes = resource({
    params: () => {
      const companyId = this.current.id();
      return companyId ? { companyId, agentId: this.agentId() } : undefined;
    },
    loader: ({ params }) => this.api.invoke(getAgent, params),
  });
  protected readonly agent = computed(() =>
    this.agentRes.hasValue() ? this.agentRes.value() : undefined,
  );
  protected readonly notFound = computed(
    () => !this.agent() && toProblem(this.agentRes.error()).status === 404,
  );
  protected readonly editable = computed(() => {
    const agent = this.agent();
    return !!agent && canEditAgent(agent);
  });
}
