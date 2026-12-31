import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowLeft, lucideCircleAlert, lucidePencil } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButton } from '@spartan-ng/helm/button';
import { Api } from '../../../api/generated/api';
import { getAgent } from '../../../api/generated/functions';
import { toProblem } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { canEditAgent } from '../../../core/permissions';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { NotFound } from '../../not-found';
import { AgentTestCases } from './agent-test-cases';

/**
 * The test cases of an agent, `agents/:agentId/tests` (ADR-0138), for whoever edits it: how past
 * conversations began and requests written here, run on the agent as it is saved. A change is
 * tried from the editor before it is saved. `?testId=` opens a test's comparison, where the
 * test's conversation links.
 */
@Component({
  selector: 'app-agent-tests',
  imports: [
    RouterLink,
    NgIcon,
    HlmAlertImports,
    HlmButton,
    AgentTestCases,
    ErrorState,
    ListSkeleton,
    NotFound,
  ],
  providers: [provideIcons({ lucideArrowLeft, lucideCircleAlert, lucidePencil })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let companyId = current.id();
    @if (notFound()) {
      <app-not-found />
    } @else {
      <div class="flex flex-col gap-5">
        <a
          hlmBtn
          variant="ghost"
          size="sm"
          class="-ms-3 self-start"
          [routerLink]="['/c', companyId, 'agents', agentId()]"
        >
          <ng-icon name="lucideArrowLeft" aria-hidden="true" />
          {{ agent()?.name ?? 'Agent' }}
        </a>
        @if (agent(); as a) {
          <header
            class="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-x-8"
          >
            <div class="flex min-w-0 flex-col gap-1 sm:flex-[1_1_28rem]">
              <h1 class="text-xl font-bold tracking-tight text-balance sm:text-2xl">
                Test cases of {{ a.name }}
              </h1>
              <p class="text-muted-foreground max-w-prose text-sm text-pretty">
                Run how past conversations began again, and compare the new result with the old one.
                A test reads with your accounts and writes nothing outside Tinfirm: what it would
                write is listed. To try a change before you save it, open the editor and pick “Try
                on test cases”.
              </p>
            </div>
            @if (editable()) {
              <a
                hlmBtn
                variant="outline"
                size="sm"
                class="self-start sm:self-auto"
                data-testid="edit-agent"
                [routerLink]="['/c', companyId, 'agents', a.id, 'edit']"
              >
                <ng-icon name="lucidePencil" aria-hidden="true" />
                Edit {{ a.name }}
              </a>
            }
          </header>
          @if (!editable()) {
            <div hlmAlert data-testid="not-editable">
              <ng-icon name="lucideCircleAlert" aria-hidden="true" />
              <h2 hlmAlertTitle>You cannot test this agent</h2>
              <p hlmAlertDescription>
                Only its owner and the company’s admins read its test cases and run them.
              </p>
            </div>
          } @else if (companyId) {
            <app-agent-test-cases
              [companyId]="companyId"
              [agentId]="a.id"
              [agentName]="a.name"
              [version]="a.version"
              [manage]="true"
              [test]="testId() ?? null"
              (testClosed)="forgetTest()"
            />
          }
        } @else if (agentRes.error()) {
          <app-error-state
            [error]="agentRes.error()"
            heading="Couldn't load this agent"
            (retry)="agentRes.reload()"
          />
        } @else {
          <app-list-skeleton [rows]="3" />
        }
      </div>
    }
  `,
})
export class AgentTests {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  protected readonly current = inject(CurrentCompany);

  readonly agentId = input.required<string>();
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

  /** Once closed, the comparison does not open again on a reload. */
  protected forgetTest(): void {
    if (!this.testId()) return;
    void this.router.navigate([], { queryParams: { testId: null }, replaceUrl: true });
  }
}
