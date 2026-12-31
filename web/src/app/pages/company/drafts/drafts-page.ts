import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowLeft,
  lucideExternalLink,
  lucideFileInput,
  lucideListChecks,
  lucideMonitorSmartphone,
  lucideWandSparkles,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import type { Draft } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { mediaQuery, WIDE_SCREEN } from '../../../core/media-query';
import { mayWork } from '../../../core/permissions';
import { pollWhileVisible } from '../../../core/polling';
import { ErrorState } from '../../../shared/error-state';
import { DRAFT_SOURCE_ICONS } from '../../../shared/labels';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { PageHeader } from '../../../shared/page-header';
import { DraftDesk } from './draft-desk';
import { DraftLine } from './draft-line';
import { DraftReview } from './draft-review';
import { applicableDrafts, type DraftGroup, draftGroups } from './drafts';

/** How often the drafts are read again while the page is visible: an AI client adds them any time. */
const POLL_MS = 15_000;

/**
 * Every draft proposed to the person, `/c/:companyId/drafts` (ADR-0132, ADR-0139): from the Setup
 * assistant, from their AI clients and from the files they imported, grouped by who proposed them,
 * what waits first and what was decided folded under it. Beside the list, or on a phone as a screen of its own, the open draft's review
 * (`/drafts/:draftId`, where an AI client's link and the inbox lead). A decided draft leads to the
 * next; "Apply all" applies what a group makes new, in order.
 */
@Component({
  selector: 'app-drafts-page',
  imports: [
    RouterLink,
    NgIcon,
    HlmButton,
    HlmEmptyImports,
    HlmSpinner,
    DraftLine,
    DraftReview,
    ErrorState,
    ListSkeleton,
    PageHeader,
  ],
  providers: [
    DraftDesk,
    provideIcons({
      lucideArrowLeft,
      lucideExternalLink,
      lucideFileInput,
      lucideListChecks,
      lucideMonitorSmartphone,
      lucideWandSparkles,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-5' },
  template: `
    @let companyId = current.id() ?? '';
    @let one = onReview();
    @if (!one) {
      <app-page-header
        title="Drafts"
        description="What the Setup assistant and your AI clients propose, and the agents you import. Nothing changes until you apply a draft, and it is applied as you."
      />
    } @else {
      <a
        hlmBtn
        variant="ghost"
        size="sm"
        class="-ms-3 -mb-2 self-start max-sm:h-10"
        data-testid="drafts-back"
        [routerLink]="['/c', companyId, 'drafts']"
      >
        <ng-icon name="lucideArrowLeft" aria-hidden="true" />
        Drafts
        @if (desk.waiting().length > 0) {
          <span class="text-muted-foreground font-normal"
            >{{ desk.waiting().length }} to review</span
          >
        }
      </a>
    }

    @if (!desk.loaded() && desk.error()) {
      <app-error-state
        [error]="desk.error()"
        heading="Couldn't load your drafts"
        (retry)="desk.reload()"
      />
    } @else if (!desk.loaded()) {
      <app-list-skeleton [rows]="3" />
    } @else if (groups().length === 0 && !draftId()) {
      <div hlmEmpty class="border border-dashed" data-testid="drafts-empty">
        <div hlmEmptyHeader>
          <div hlmEmptyMedia variant="icon">
            <ng-icon name="lucideListChecks" aria-hidden="true" />
          </div>
          <h2 hlmEmptyTitle>No drafts</h2>
          <p hlmEmptyDescription>
            Ask the Setup assistant, or an AI client of yours such as Claude Code, for an agent, a
            trigger or a change to one. What it proposes waits here until you apply it.
          </p>
        </div>
        <div hlmEmptyContent>
          <div class="flex flex-wrap justify-center gap-2">
            @if (works()) {
              <a
                hlmBtn
                variant="outline"
                class="max-md:h-11"
                [routerLink]="['/c', companyId, 'assistant']"
              >
                <ng-icon
                  name="lucideWandSparkles"
                  class="text-muted-foreground"
                  aria-hidden="true"
                />
                Ask the Setup assistant
              </a>
            }
            <a
              hlmBtn
              variant="outline"
              class="max-md:h-11"
              href="https://docs.tinfirm.com/user-guide/ai-clients/"
              target="_blank"
              rel="noopener"
            >
              Connect an AI client
              <ng-icon name="lucideExternalLink" class="text-muted-foreground" aria-hidden="true" />
            </a>
          </div>
        </div>
      </div>
    } @else {
      <div class="grid min-w-0 gap-5 lg:grid-cols-[21rem_minmax(0,1fr)] lg:items-start">
        @if (!one) {
          <nav
            class="flex min-w-0 flex-col gap-5 lg:sticky lg:top-18 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto"
            aria-label="Drafts"
            data-testid="drafts-list"
          >
            @for (group of groups(); track group.key) {
              <section
                class="flex flex-col gap-2"
                [attr.data-group]="group.key"
                [attr.aria-label]="'From ' + group.name"
              >
                <div class="flex min-h-8 items-center gap-2 px-1">
                  <ng-icon
                    size="16"
                    class="text-muted-foreground shrink-0"
                    aria-hidden="true"
                    [name]="sourceIcons[group.source]"
                  />
                  <div class="flex min-w-0 flex-1 flex-col">
                    <h2 class="truncate text-sm font-bold">{{ group.name }}</h2>
                    @if (group.conversation; as c) {
                      <a
                        class="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 truncate rounded-sm text-xs underline-offset-2 outline-none hover:underline focus-visible:ring-3"
                        [routerLink]="['/c', companyId, 'conversations', c.id]"
                        >{{ c.title }}</a
                      >
                    }
                  </div>
                  @if (applicable(group); as n) {
                    @if (n > 1) {
                      <button
                        hlmBtn
                        size="sm"
                        variant="outline"
                        type="button"
                        class="shrink-0 max-sm:h-10"
                        data-testid="apply-all"
                        [disabled]="desk.busy() !== null"
                        (click)="applyAll(group)"
                      >
                        @if (desk.busy() === group.key) {
                          <hlm-spinner aria-hidden="true" />
                        }
                        {{
                          n === group.waiting.length
                            ? 'Apply all (' + n + ')'
                            : 'Apply ' + n + ' new'
                        }}
                      </button>
                    }
                  }
                </div>
                @if (group.waiting.length > 0) {
                  <ul class="bg-card divide-y overflow-hidden rounded-[14px] border">
                    @for (d of group.waiting; track d.id) {
                      <li>
                        <a
                          class="hover:bg-accent focus-visible:ring-ring/50 aria-[current=true]:bg-accent flex min-h-14 px-3.5 py-2.5 outline-none focus-visible:ring-3 focus-visible:ring-inset"
                          data-testid="draft-link"
                          [routerLink]="['/c', companyId, 'drafts', d.id]"
                          [attr.data-draft]="d.id"
                          [attr.aria-current]="shown()?.id === d.id"
                        >
                          <app-draft-line
                            [draft]="d"
                            [drafts]="desk.drafts()"
                            [failed]="!!desk.errors()[d.id]"
                          />
                        </a>
                      </li>
                    }
                  </ul>
                }
                @if (group.done.length > 0) {
                  <details class="group/done" data-testid="drafts-done" [open]="isDoneOpen(group)">
                    <summary
                      class="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 w-fit cursor-pointer rounded-sm px-1 py-1 text-xs font-semibold outline-none focus-visible:ring-3"
                    >
                      Decided ({{ group.done.length }})
                    </summary>
                    <ul class="divide-y rounded-[14px] border mt-1.5 overflow-hidden">
                      @for (d of group.done; track d.id) {
                        <li>
                          <a
                            class="hover:bg-accent focus-visible:ring-ring/50 aria-[current=true]:bg-accent flex min-h-13 px-3.5 py-2 outline-none focus-visible:ring-3 focus-visible:ring-inset"
                            data-testid="draft-link"
                            [routerLink]="['/c', companyId, 'drafts', d.id]"
                            [attr.data-draft]="d.id"
                            [attr.aria-current]="shown()?.id === d.id"
                          >
                            <app-draft-line [draft]="d" [drafts]="desk.drafts()" />
                          </a>
                        </li>
                      }
                    </ul>
                  </details>
                }
              </section>
            }
          </nav>
        }

        @if (wide() || one) {
          <div class="min-w-0">
            @if (shown(); as d) {
              <app-draft-review
                class="bg-card rounded-[20px] border"
                [companyId]="companyId"
                [draft]="d"
                (opened)="open($event)"
              />
            } @else if (draftId()) {
              <div hlmEmpty class="border border-dashed" data-testid="draft-gone">
                <div hlmEmptyHeader>
                  <h2 hlmEmptyTitle>This draft is gone</h2>
                  <p hlmEmptyDescription>
                    Drafts are kept for 30 days, and only the person they were proposed to sees
                    them. Ask for a new one if you still need it.
                  </p>
                </div>
              </div>
            } @else {
              <div hlmEmpty class="border border-dashed" data-testid="drafts-all-done">
                <div hlmEmptyHeader>
                  <h2 hlmEmptyTitle>Nothing waits for you</h2>
                  <p hlmEmptyDescription>
                    You decided every draft. Open one at the left to see what came of it.
                  </p>
                </div>
              </div>
            }
          </div>
        }
      </div>
    }
  `,
})
export class DraftsPage {
  private readonly router = inject(Router);
  protected readonly current = inject(CurrentCompany);
  protected readonly desk = inject(DraftDesk);

  /** From the route (`/c/:companyId/drafts/:draftId`); absent on the list. */
  readonly draftId = input<string | undefined>(undefined);

  protected readonly sourceIcons = DRAFT_SOURCE_ICONS;
  protected readonly wide = mediaQuery(WIDE_SCREEN, true);
  protected readonly works = computed(() => mayWork(this.current.access()));
  protected readonly groups = computed(() => draftGroups(this.desk.drafts()));
  /**
   * Beside the list, the draft that opens while none is picked: the first that waits, kept once it
   * is decided so that its review says what came of it.
   */
  private readonly first = linkedSignal<
    { picked: string | undefined; drafts: readonly Draft[] },
    string | null
  >({
    source: () => ({ picked: this.draftId(), drafts: this.desk.drafts() }),
    computation: ({ picked, drafts }, previous) => {
      const kept = previous?.source.picked === picked ? previous?.value : null;
      if (kept && drafts.some((d) => d.id === kept)) return kept;
      return draftGroups(drafts)[0]?.waiting[0]?.id ?? null;
    },
  });
  /** The open draft: the picked one, or on a wide screen the first. */
  protected readonly shown = computed<Draft | null>(() => {
    const id = this.draftId() ?? (this.wide() ? this.first() : null);
    return id ? this.desk.find(id) : null;
  });
  /** On a phone the review is a screen of its own. */
  protected readonly onReview = computed(() => !!this.draftId() && !this.wide());

  constructor() {
    effect(() => {
      const companyId = this.current.id();
      if (companyId) untracked(() => this.desk.look({ companyId }));
    });
    pollWhileVisible(() => {
      if (this.desk.busy() === null) this.desk.reload();
    }, POLL_MS);
  }

  /** How many of a group Apply all would apply now. */
  protected applicable(group: DraftGroup): number {
    return applicableDrafts(this.siblings(group)).length;
  }

  protected isDoneOpen(group: DraftGroup): boolean {
    return group.done.some((d) => d.id === this.shown()?.id);
  }

  protected open(draft: Draft): void {
    void this.router.navigate(['/c', this.current.id(), 'drafts', draft.id]);
  }

  /** Applies the group's new things in order; the first refused one opens, with why. */
  protected async applyAll(group: DraftGroup): Promise<void> {
    const refused = await this.desk.applyAll(group.key, this.siblings(group));
    if (refused) this.open(refused);
  }

  private siblings(group: DraftGroup): Draft[] {
    return [...group.done, ...group.waiting].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
}
