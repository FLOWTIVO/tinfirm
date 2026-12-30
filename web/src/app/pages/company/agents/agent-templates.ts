import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowLeft, lucideArrowRight } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { Api } from '../../../api/generated/api';
import { listAgentTemplates } from '../../../api/generated/functions';
import type { AgentTemplateSummary } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { ErrorState } from '../../../shared/error-state';
import { SYSTEM_KIND_LABELS } from '../../../shared/labels';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { PageHeader } from '../../../shared/page-header';

/**
 * The templates of agents that ship with Tinfirm, `/c/:companyId/agents/templates` (ADR-0139). Each
 * opens the editor of a new agent, filled in for this company; the page itself stores nothing.
 */
@Component({
  selector: 'app-agent-templates',
  imports: [RouterLink, NgIcon, HlmButton, ErrorState, ListSkeleton, PageHeader],
  providers: [provideIcons({ lucideArrowLeft, lucideArrowRight })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let companyId = current.id();
    <div class="flex flex-col gap-5">
      <a
        hlmBtn
        variant="ghost"
        size="sm"
        class="-ms-3 -mb-2 self-start"
        [routerLink]="['/c', companyId, 'agents']"
      >
        <ng-icon name="lucideArrowLeft" aria-hidden="true" />
        Agents
      </a>
      <app-page-header
        title="Start from a template"
        description="An agent for a common job, with its instructions and tools filled in. You adjust it before you save it. Each of its writes asks first."
      />
      @if (templatesRes.isLoading() && !templatesRes.hasValue()) {
        <app-list-skeleton [rows]="4" />
      } @else if (templatesRes.error()) {
        <app-error-state
          [error]="templatesRes.error()"
          heading="Couldn't load the templates"
          (retry)="templatesRes.reload()"
        />
      } @else {
        <ul class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Templates">
          @for (t of templates(); track t.key) {
            <li
              class="bg-card hover:border-primary/50 focus-within:ring-ring/50 relative flex min-w-0 flex-col gap-2 rounded-xl border p-4 focus-within:ring-3"
              [attr.data-testid]="'template-' + t.key"
            >
              <h2 class="font-semibold">
                <!-- The whole card is the link. -->
                <a
                  class="outline-none after:absolute after:inset-0 after:rounded-xl"
                  [routerLink]="['/c', companyId, 'agents', 'new']"
                  [queryParams]="{ template: t.key }"
                  >{{ t.name }}</a
                >
              </h2>
              <p class="text-muted-foreground text-sm text-pretty">{{ t.description }}</p>
              <p
                class="mt-auto flex items-end justify-between gap-3 pt-1 text-xs"
                data-testid="template-systems"
              >
                <span class="text-muted-foreground text-pretty">{{ systemsText(t) }}</span>
                <ng-icon
                  name="lucideArrowRight"
                  size="16"
                  class="text-primary shrink-0"
                  aria-hidden="true"
                />
              </p>
            </li>
          }
        </ul>
      }
    </div>
  `,
})
export class AgentTemplates {
  private readonly api = inject(Api);
  protected readonly current = inject(CurrentCompany);

  protected readonly templatesRes = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(listAgentTemplates, { companyId }),
  });
  protected readonly templates = computed<readonly AgentTemplateSummary[]>(() =>
    this.templatesRes.hasValue() ? (this.templatesRes.value()?.items ?? []) : [],
  );

  /** "Works with Jira Cloud, GitHub or GitLab". */
  protected systemsText(template: AgentTemplateSummary): string {
    const names = template.systems.map((kind) => SYSTEM_KIND_LABELS[kind]);
    if (names.length === 0) return 'Needs no system';
    const last = names.pop()!;
    return `Works with ${names.length > 0 ? `${names.join(', ')} or ${last}` : last}`;
  }
}
