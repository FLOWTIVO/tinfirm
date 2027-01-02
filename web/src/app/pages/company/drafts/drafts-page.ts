import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideExternalLink, lucideListChecks, lucideWandSparkles } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import type { Draft } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { LIST_AND_ITEM, mediaQuery } from '../../../core/media-query';
import { mayWork } from '../../../core/permissions';
import { pollWhileVisible } from '../../../core/polling';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Folded } from '../../../shared/place/folded';
import { PlacePage } from '../../../shared/place/place-page';
import { Sheet } from '../../../shared/place/rows';
import { THING } from '../../../shared/place/thing-page';
import { Time } from '../../../shared/time';
import { ApplyDrafts } from './apply-drafts';
import { DraftDesk } from './draft-desk';
import { DraftLine } from './draft-line';
import { DraftReview } from './draft-review';
import { applicableDrafts, decidedDrafts, type DraftGroup, draftGroups } from './drafts';

/** How often the drafts are read again while the page is visible: an AI client adds them any time. */
const POLL_MS = 15_000;

/**
 * Every draft proposed to the person, `/c/:companyId/drafts` (ADR-0132, ADR-0139, ADR-0146): from the
 * Setup assistant, from their AI clients and from the files they imported. What waits is listed by
 * who proposed it, and what was decided is folded at the end. Beside the list, or on a smaller
 * screen as a screen of its own, the open draft's review (`/drafts/:draftId`, where an AI client's
 * link and the inbox lead). A decided draft leads to the next; "Apply all" applies what a group
 * makes new, in order, once the person read which.
 */
@Component({
  selector: 'app-drafts-page',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    NgIcon,
    HlmButton,
    HlmEmptyImports,
    HlmSpinner,
    ApplyDrafts,
    DraftLine,
    DraftReview,
    ErrorState,
    Folded,
    ListSkeleton,
    PlacePage,
    Sheet,
    THING,
    Time,
  ],
  providers: [
    DraftDesk,
    provideIcons({ lucideExternalLink, lucideListChecks, lucideWandSparkles }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)]',
    '[class]': "beside() ? 'grid-cols-[22.5rem_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]'",
  },
  template: `
    @let companyId = current.id() ?? '';
    @if (beside()) {
      <app-place-page
        id="inbox"
        heading="Drafts"
        backLabel="the inbox"
        beside
        [back]="['/c', companyId, 'inbox']"
      >
        <app-sheet><ng-container [ngTemplateOutlet]="list" /></app-sheet>
      </app-place-page>
      <section
        class="bg-card @container my-3 me-3 flex min-h-0 min-w-0 flex-col overflow-clip rounded-[20px] border"
        aria-label="The open draft"
      >
        <ng-container [ngTemplateOutlet]="review" />
      </section>
    } @else if (draftId() && desk.loaded()) {
      <div
        class="bg-card @container flex min-h-0 min-w-0 flex-1 flex-col overflow-clip md:m-3 md:rounded-[20px] md:border"
      >
        <ng-container [ngTemplateOutlet]="review" />
      </div>
    } @else {
      <app-thing-page
        heading="Drafts"
        backLabel="the inbox"
        [back]="['/c', companyId, 'inbox']"
        [keepQuery]="false"
      >
        @if (desk.waiting().length; as n) {
          <span thingState data-testid="drafts-wait">{{
            n === 1 ? '1 waits for you' : n + ' wait for you'
          }}</span>
        }
        <ng-container [ngTemplateOutlet]="list" />
      </app-thing-page>
    }

    <app-apply-drafts [drafts]="asked()" (apply)="applyAll()" (closed)="askedOf.set(null)" />

    <ng-template #list>
      @if (!desk.loaded() && desk.error()) {
        <app-error-state
          class="block p-4"
          [error]="desk.error()"
          heading="Couldn't load your drafts"
          (retry)="desk.reload()"
        />
      } @else if (!desk.loaded()) {
        <app-list-skeleton class="block p-4" [rows]="3" />
      } @else if (desk.drafts().length === 0) {
        <div hlmEmpty data-testid="drafts-empty">
          <div hlmEmptyHeader>
            <div hlmEmptyMedia variant="icon">
              <ng-icon name="lucideListChecks" aria-hidden="true" />
            </div>
            <h2 hlmEmptyTitle>No drafts</h2>
            <p hlmEmptyDescription>
              Ask the Setup assistant, or an AI client of yours such as Claude Code, for an agent, a
              trigger or a change to one. What it proposes waits here until you apply it, and it is
              applied as you.
            </p>
          </div>
          <div hlmEmptyContent>
            <div class="flex flex-wrap justify-center gap-2">
              @if (works()) {
                <a hlmBtn variant="outline" [routerLink]="['/c', companyId, 'assistant']">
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
                href="https://docs.tinfirm.com/user-guide/ai-clients/"
                target="_blank"
                rel="noopener"
              >
                Connect an AI client
                <ng-icon
                  name="lucideExternalLink"
                  class="text-muted-foreground"
                  aria-hidden="true"
                />
              </a>
            </div>
          </div>
        </div>
      } @else {
        <nav class="flex flex-col divide-y" aria-label="Drafts" data-testid="drafts-list">
          @for (group of groups(); track group.key) {
            <section [attr.data-group]="group.key" [attr.aria-label]="'From ' + group.name">
              <div
                class="text-muted-foreground flex min-h-12 items-center gap-2 border-b px-4 text-[0.8125rem] leading-[1.125rem] md:min-h-10.5 @2xl:px-4.5"
              >
                <h2 class="text-foreground max-w-[60%] shrink-0 truncate font-semibold">
                  {{ group.name }}
                </h2>
                @if (group.conversation; as c) {
                  <a
                    class="hover:text-foreground focus-visible:ring-ring/50 min-w-0 truncate rounded-sm underline-offset-2 outline-none hover:underline focus-visible:ring-3 max-md:py-3"
                    [routerLink]="['/c', companyId, 'conversations', c.id]"
                    >{{ c.title }}</a
                  >
                }
                <app-time
                  class="shrink-0"
                  mode="short"
                  [value]="group.waiting[group.waiting.length - 1].createdAt"
                />
                @if (applicable(group); as n) {
                  @if (n.length > 1) {
                    <button
                      hlmBtn
                      size="sm"
                      variant="ghost"
                      type="button"
                      class="text-primary hover:text-primary -me-3 ms-auto shrink-0 max-md:h-11"
                      data-testid="apply-all"
                      [disabled]="desk.busy() !== null"
                      (click)="askedOf.set(group.key)"
                    >
                      @if (desk.busy() === group.key) {
                        <hlm-spinner aria-hidden="true" />
                      }
                      {{
                        n.length === group.waiting.length
                          ? 'Apply all ' + n.length
                          : 'Apply ' + n.length + ' new'
                      }}
                    </button>
                  }
                }
              </div>
              <ul class="divide-y">
                @for (d of group.waiting; track d.id) {
                  <li>
                    <ng-container
                      [ngTemplateOutlet]="row"
                      [ngTemplateOutletContext]="{ $implicit: d }"
                    />
                  </li>
                }
              </ul>
            </section>
          } @empty {
            <p
              class="text-muted-foreground px-4 py-3.5 text-sm @2xl:px-4.5"
              data-testid="drafts-none-wait"
            >
              Nothing waits for you.
            </p>
          }
          @if (decided().length > 0) {
            <app-folded
              class="py-1.5 [&_summary]:ms-4 @2xl:[&_summary]:ms-4.5"
              heading="Decided"
              data-testid="drafts-done"
              [count]="decided().length"
              [unfolded]="doneOpen()"
            >
              <ul class="divide-y border-t">
                @for (d of decided(); track d.id) {
                  <li>
                    <ng-container
                      [ngTemplateOutlet]="row"
                      [ngTemplateOutletContext]="{ $implicit: d }"
                    />
                  </li>
                }
              </ul>
            </app-folded>
          }
        </nav>
      }
    </ng-template>

    <ng-template #row let-d>
      <a
        class="hover:bg-accent/50 focus-visible:ring-ring/50 aria-[current=page]:bg-accent flex min-h-15 px-4 py-2.5 outline-none focus-visible:ring-3 focus-visible:ring-inset @2xl:px-4.5"
        data-testid="draft-link"
        [routerLink]="['/c', companyId, 'drafts', d.id]"
        [attr.data-draft]="d.id"
        [attr.aria-current]="beside() && shown()?.id === d.id ? 'page' : null"
      >
        <app-draft-line [draft]="d" [drafts]="desk.drafts()" [failed]="!!desk.errors()[d.id]" />
      </a>
    </ng-template>

    <ng-template #review>
      @if (shown(); as d) {
        <app-draft-review
          [companyId]="companyId"
          [draft]="d"
          [back]="beside() ? null : ['/c', companyId, 'drafts']"
          (opened)="open($event)"
        />
      } @else {
        <div hlmEmpty [attr.data-testid]="draftId() ? 'draft-gone' : 'drafts-all-done'">
          <div hlmEmptyHeader>
            @if (draftId()) {
              <h2 hlmEmptyTitle>This draft is gone</h2>
              <p hlmEmptyDescription>
                Drafts are kept for 30 days, and only the person they were proposed to sees them.
                Ask for a new one if you still need it.
              </p>
            } @else {
              <h2 hlmEmptyTitle>Nothing waits for you</h2>
              <p hlmEmptyDescription>
                You decided every draft. Open one at the left to see what came of it.
              </p>
            }
          </div>
          @if (!beside()) {
            <div hlmEmptyContent>
              <a hlmBtn variant="outline" [routerLink]="['/c', companyId, 'drafts']">All drafts</a>
            </div>
          }
        </div>
      }
    </ng-template>
  `,
})
export class DraftsPage {
  private readonly router = inject(Router);
  protected readonly current = inject(CurrentCompany);
  protected readonly desk = inject(DraftDesk);

  /** From the route (`/c/:companyId/drafts/:draftId`); absent on the list. */
  readonly draftId = input<string | undefined>(undefined);

  private readonly roomy = mediaQuery(LIST_AND_ITEM, true);
  protected readonly works = computed(() => mayWork(this.current.access()));
  /** Who proposed something that waits. */
  protected readonly groups = computed(() =>
    draftGroups(this.desk.drafts()).filter((g) => g.waiting.length > 0),
  );
  protected readonly decided = computed(() => decidedDrafts(this.desk.drafts()));
  /** The review stands beside the list. */
  protected readonly beside = computed(
    () => this.roomy() && (this.desk.drafts().length > 0 || !!this.draftId()),
  );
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
    const id = this.draftId() ?? (this.roomy() ? this.first() : null);
    return id ? this.desk.find(id) : null;
  });
  protected readonly doneOpen = computed(
    () => this.beside() && !!this.shown() && this.shown()!.state !== 'PROPOSED',
  );
  /** The group whose "Apply all" asks before it applies. */
  protected readonly askedOf = signal<string | null>(null);
  protected readonly asked = computed(() => {
    const group = this.groups().find((g) => g.key === this.askedOf());
    return group ? this.applicable(group) : [];
  });

  constructor() {
    effect(() => {
      const companyId = this.current.id();
      if (companyId) untracked(() => this.desk.look({ companyId }));
    });
    pollWhileVisible(() => {
      if (this.desk.busy() === null) this.desk.reload();
    }, POLL_MS);
  }

  /** What of a group Apply all would apply now. */
  protected applicable(group: DraftGroup): Draft[] {
    return applicableDrafts(this.siblings(group));
  }

  protected open(draft: Draft): void {
    void this.router.navigate(['/c', this.current.id(), 'drafts', draft.id]);
  }

  /** Applies the group's new things in order; the first refused one opens, with why. */
  protected async applyAll(): Promise<void> {
    const group = this.groups().find((g) => g.key === this.askedOf());
    this.askedOf.set(null);
    if (!group) return;
    const refused = await this.desk.applyAll(group.key, this.siblings(group));
    if (refused) this.open(refused);
  }

  private siblings(group: DraftGroup): Draft[] {
    return [...group.done, ...group.waiting].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
}
