import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import {
  lucideCalendarDays,
  lucideGitPullRequestArrow,
  lucideHammer,
  lucideLayoutTemplate,
  lucideNewspaper,
  lucideShieldAlert,
  lucideSquarePen,
  lucideTags,
} from '@ng-icons/lucide';
import { Api } from '../../../api/generated/api';
import { listAgentTemplates } from '../../../api/generated/functions';
import type { AgentTemplateSummary } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { ErrorState } from '../../../shared/error-state';
import { SYSTEM_KIND_LABELS } from '../../../shared/labels';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import { NewAgentMenu } from './new-agent-menu';

/** The job of each template that ships with Tinfirm, as a picture. */
const ICONS: Readonly<Record<string, string>> = {
  'issue-triager': 'lucideTags',
  'issue-writer': 'lucideSquarePen',
  'issue-developer': 'lucideHammer',
  'change-request-reviewer': 'lucideGitPullRequestArrow',
  'release-writer': 'lucideNewspaper',
  'vulnerability-watch': 'lucideShieldAlert',
  'weekly-brief': 'lucideCalendarDays',
};

/**
 * The agents that ship with Tinfirm to start one's own from (ADR-0139), a tab of the Agents: each
 * with its instructions and tools filled in. Picking one opens the editor of a new agent.
 */
@Component({
  selector: 'app-agent-templates',
  imports: [RouterLink, ErrorState, ListSkeleton, NewAgentMenu, PlacePage, ...ROWS],
  providers: [
    provideIcons({
      lucideCalendarDays,
      lucideGitPullRequestArrow,
      lucideHammer,
      lucideLayoutTemplate,
      lucideNewspaper,
      lucideShieldAlert,
      lucideSquarePen,
      lucideTags,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id() ?? '';
    <app-place-page id="agents">
      <app-new-agent-menu pageActions [companyId]="companyId" />
      <p
        class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty max-md:px-4 max-md:pt-3 md:-mb-1"
      >
        Filled in for a common job. You adjust it before you create it, and each write asks first.
      </p>
      @if (templatesRes.isLoading() && !templatesRes.hasValue()) {
        <app-sheet><app-list-skeleton class="block p-4" [rows]="5" /></app-sheet>
      } @else if (templatesRes.error()) {
        <app-error-state
          class="block max-md:p-4"
          [error]="templatesRes.error()"
          heading="Couldn't load the templates"
          (retry)="templatesRes.reload()"
        />
      } @else {
        <app-sheet class="max-md:border-t">
          <app-row-group label="Templates">
            @for (t of templates(); track t.key) {
              <li [attr.data-testid]="'template-' + t.key">
                <a
                  app-row
                  stacked
                  [heading]="t.name"
                  [routerLink]="['/c', companyId, 'agents', 'new']"
                  [queryParams]="{ template: t.key }"
                >
                  <app-tile rowLead [icon]="iconOf(t)" />
                  <!-- Two lines say what it does; the systems end the last one of a narrow list. -->
                  <span rowNote class="line-clamp-3 whitespace-normal!">
                    {{ t.description }}
                    <span class="sr-only @max-2xl:not-sr-only" data-testid="template-systems">{{
                      systemsText(t)
                    }}</span>
                  </span>
                  <span rowMeta class="text-muted-foreground" aria-hidden="true">{{
                    systemNames(t)
                  }}</span>
                </a>
              </li>
            }
          </app-row-group>
        </app-sheet>
      }
    </app-place-page>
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

  protected iconOf(template: AgentTemplateSummary): string {
    return ICONS[template.key] ?? 'lucideLayoutTemplate';
  }

  /** "Jira Cloud, GitHub, GitLab": for the column. */
  protected systemNames(template: AgentTemplateSummary): string {
    return template.systems.map((kind) => SYSTEM_KIND_LABELS[kind]).join(', ');
  }

  /** "Works with Jira Cloud, GitHub or GitLab." */
  protected systemsText(template: AgentTemplateSummary): string {
    const names = template.systems.map((kind) => SYSTEM_KIND_LABELS[kind]);
    if (names.length === 0) return 'Needs no system.';
    const last = names.pop()!;
    return `Works with ${names.length > 0 ? `${names.join(', ')} or ${last}` : last}.`;
  }
}
