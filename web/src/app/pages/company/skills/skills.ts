import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight, lucideLibraryBig, lucidePlus } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { Api } from '../../../api/generated/api';
import { listGroups, listSkills } from '../../../api/generated/functions';
import type { SkillSummary } from '../../../api/generated/models';
import { CallerPrincipal } from '../../../core/caller-principal';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { listAndPage } from '../../../core/list-and-page';
import { ListChanges } from '../../../core/list-changes';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { pagedResource } from '../../../core/paged-resource';
import { mayWork } from '../../../core/permissions';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { LoadMore } from '../../../shared/load-more';
import { FIND } from '../../../shared/place/find';
import { ListAndPageFrame } from '../../../shared/place/list-and-page-frame';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import { sharedWithText, usedByText } from './skill-labels';

const PAGE_SIZE = 100;
/** How long typing waits before the search runs. */
const SEARCH_DELAY_MS = 300;

/**
 * The company's library of skills (ADR-0064, the skills contract §6), the Skills tab of Agents: the
 * live skills the reader sees, by name (their own, those shared with their groups or with them, and
 * for OWNER and ADMIN every skill), searched on name and description (`?q=`), with the open one
 * beside them on a wide screen. Each row says its latest version, what it is for and, for whoever
 * edits it, how many agents pin it; a wide list also whom it is shared with and its owner. Every
 * member creates skills.
 */
@Component({
  selector: 'app-skills',
  imports: [
    RouterLink,
    RouterOutlet,
    NgIcon,
    HlmButton,
    HlmEmptyImports,
    ErrorState,
    ...FIND,
    ListAndPageFrame,
    ListSkeleton,
    LoadMore,
    PlacePage,
    ...ROWS,
  ],
  providers: [provideIcons({ lucideChevronRight, lucideLibraryBig, lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id() ?? '';
    @let beside = !!at.openId();
    <app-list-and-page [at]="at">
      <app-place-page list id="agents" [beside]="beside">
        <ng-container pageActions>
          @if (beside) {
            <app-find-button
              outlined
              label="Find a skill"
              [(open)]="finding"
              [q]="typed()"
              (qChange)="onType($event)"
            />
          }
          @if (member()) {
            <a
              hlmBtn
              data-testid="new-skill"
              queryParamsHandling="preserve"
              [variant]="phone() ? 'outline' : 'default'"
              [size]="beside ? 'icon' : 'default'"
              [attr.aria-label]="beside ? 'New skill' : null"
              [routerLink]="['/c', companyId, 'skills', 'new']"
            >
              <ng-icon name="lucidePlus" aria-hidden="true" />
              @if (!beside) {
                {{ phone() ? 'New' : 'New skill' }}
              }
            </a>
          }
        </ng-container>
        <ng-container pageBar>
          @if (!beside) {
            <p class="text-muted-foreground text-[0.8125rem] max-md:hidden">
              A procedure written once, for every agent that needs it.
            </p>
          }
          @if (!nothing() || typed()) {
            <app-find
              label="Find a skill"
              [shown]="!beside"
              [open]="finding()"
              [q]="typed()"
              (qChange)="onType($event)"
            />
          }
        </ng-container>

        @if (skills.firstLoad()) {
          <app-sheet><app-list-skeleton class="block p-4" [rows]="5" /></app-sheet>
        } @else if (skills.failed()) {
          <app-error-state
            class="block max-md:p-4"
            [error]="skills.error()"
            heading="Couldn't load the skills"
            (retry)="skills.retry()"
          />
        } @else if (skills.empty()) {
          <div hlmEmpty class="md:bg-card md:rounded-[14px] md:border" data-testid="skills-empty">
            <div hlmEmptyHeader>
              <div hlmEmptyMedia variant="icon">
                <ng-icon name="lucideLibraryBig" aria-hidden="true" />
              </div>
              <div hlmEmptyTitle>{{ query() ? 'No skill matches' : 'No skills yet' }}</div>
              <p hlmEmptyDescription>
                @if (query()) {
                  No skill you see has “{{ query() }}” in its name or in what it is for.
                } @else {
                  A skill is a procedure written once, for every agent that needs it: how you word a
                  ticket, what your terms mean. Yours stays private until you share it.
                }
              </p>
            </div>
            <div hlmEmptyContent>
              @if (query()) {
                <button hlmBtn variant="outline" type="button" (click)="clear()">
                  Show every skill
                </button>
              } @else if (member()) {
                <a
                  hlmBtn
                  data-testid="first-skill"
                  [routerLink]="['/c', companyId, 'skills', 'new']"
                >
                  <ng-icon name="lucidePlus" aria-hidden="true" />
                  New skill
                </a>
              }
            </div>
          </div>
        } @else {
          <app-sheet>
            <app-row-group label="Skills">
              @for (skill of skills.items(); track skill.id) {
                <li [attr.data-testid]="'skill-' + skill.id">
                  <a
                    app-row
                    stacked
                    data-testid="skill-link"
                    queryParamsHandling="preserve"
                    [heading]="skill.name"
                    [selected]="at.openId() === skill.id"
                    [routerLink]="['/c', companyId, 'skills', skill.id]"
                  >
                    <span
                      rowTag
                      data-testid="skill-version"
                      [attr.title]="'Its latest version is ' + skill.latestVersion"
                      >v{{ skill.latestVersion }}</span
                    >
                    <span rowNote>{{ skill.description }}</span>
                    @if (!beside) {
                      <span rowEnd>{{ used(skill) }}</span>
                    }
                    <span
                      rowMeta
                      class="text-muted-foreground grid grid-cols-[5.5rem_9rem_8rem_1.125rem] items-center gap-4 text-start"
                      data-testid="skill-meta"
                    >
                      <span class="truncate">{{ used(skill) }}</span>
                      <span class="truncate" title="Whom it is shared with">{{
                        sharing(skill)
                      }}</span>
                      <span class="truncate" title="Who owns it">{{ owner(skill) }}</span>
                      <ng-icon name="lucideChevronRight" size="18" aria-hidden="true" />
                    </span>
                  </a>
                </li>
              }
            </app-row-group>
          </app-sheet>
          @if (skills.moreFailed()) {
            <app-error-state
              class="block max-md:p-4"
              [error]="skills.error()"
              heading="Couldn't load more"
              (retry)="skills.retry()"
            />
          } @else if (skills.hasMore()) {
            <div class="flex justify-center p-4"><app-load-more [list]="skills" /></div>
          }
        }
      </app-place-page>
      <router-outlet />
    </app-list-and-page>
  `,
})
export class Skills {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly caller = inject(CallerPrincipal);
  protected readonly current = inject(CurrentCompany);

  protected readonly at = listAndPage('skillId');
  protected readonly phone = mediaQuery(PHONE_SCREEN);
  /** The search is open in the narrow list beside a skill. */
  protected readonly finding = signal(false);

  /** `?q=` keeps the skills whose name or description holds it. */
  readonly q = input<string | undefined>(undefined);

  /** A member who may create skills: a Viewer writes nothing (ADR-0077). */
  protected readonly member = computed(() => mayWork(this.current.access()));
  protected readonly query = computed(() => (this.q() ?? '').trim());
  /** What the search field holds, ahead of the address while the reader types. */
  protected readonly typed = linkedSignal(() => this.q() ?? '');
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly skills = pagedResource<SkillSummary, { companyId: string; q: string }>({
    params: () => {
      const companyId = this.current.id();
      return companyId ? { companyId, q: this.query() } : undefined;
    },
    load: ({ companyId, q }, cursor) =>
      this.api.invoke(listSkills, {
        companyId,
        ...(q ? { q } : {}),
        limit: PAGE_SIZE,
        cursor,
      }),
  });

  /** There is nothing to search: the library itself is empty. */
  protected readonly nothing = computed(() => this.skills.empty() && !this.query());

  /** The company's groups, to name those a skill is shared with. */
  private readonly groupsRes = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listGroups, { companyId, limit: 100, cursor })),
  });
  private readonly groupNames = computed(() => {
    const groups = this.groupsRes.hasValue() ? (this.groupsRes.value() ?? []) : [];
    return new Map(groups.map((g) => [g.id, g.name]));
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
    // A page beside the list changed a skill: the list reads itself again.
    const changes = inject(ListChanges);
    let known = changes.count('skills');
    effect(() => {
      const now = changes.count('skills');
      if (now !== known) this.skills.refresh();
      known = now;
    });
  }

  protected used(skill: SkillSummary): string {
    return usedByText(skill.agentCount);
  }

  protected sharing(skill: SkillSummary): string {
    const names = this.groupNames();
    const groups = skill.shareGroupIds.flatMap((id) => (names.has(id) ? [names.get(id)!] : []));
    return sharedWithText(groups, skill.shareGroupIds.length, [], skill.sharePrincipalIds.length);
  }

  protected owner(skill: SkillSummary): string {
    const me = this.caller.id();
    return me && me === skill.ownerPrincipalId ? 'You' : (skill.ownerName ?? 'The admins');
  }

  protected onType(value: string): void {
    this.typed.set(value);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.search(value), SEARCH_DELAY_MS);
  }

  protected search(value: string): void {
    clearTimeout(this.timer);
    const q = value.trim();
    if (q === this.query()) return;
    void this.router.navigate([], {
      queryParams: { q: q || null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected clear(): void {
    this.typed.set('');
    this.search('');
  }
}
