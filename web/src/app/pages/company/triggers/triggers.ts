import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus, lucideSparkles, lucideZap } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { Api } from '../../../api/generated/api';
import { listTriggers } from '../../../api/generated/functions';
import type { TriggerSummary } from '../../../api/generated/models';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { InboxCounts } from '../../../core/inbox-counts';
import { listAndPage } from '../../../core/list-and-page';
import { ListChanges } from '../../../core/list-changes';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { isViewer, mayWork } from '../../../core/permissions';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ListAndPageFrame } from '../../../shared/place/list-and-page-frame';
import { FIND } from '../../../shared/place/find';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import { ViewerNotice } from '../../../shared/viewer-notice';
import { matchesSearch } from '../../../shared/words';
import { sourceText } from './trigger-labels';
import { TriggerRow } from './trigger-row';
import { triggerAsks } from './trigger-state';

type Shown = 'NEEDS_YOU' | 'ACTIVE' | 'PAUSED';

/** The triggers under one heading. */
interface Group {
  readonly heading: string;
  readonly triggers: readonly TriggerSummary[];
}

/**
 * The triggers (plan §3, §7's W5 row; the package 4 contract, §6; ADR-0146): those the reader
 * authored or whose team they are in, and for OWNER and ADMIN every trigger. What the reader's
 * inbox asks about one of them comes first, then the active and the paused ones, each row with what
 * starts it, its agent, how it stands and when it fired last. Anyone who may use an agent creates
 * one. The page is the parent of the trigger's page, which opens beside it from 90rem.
 */
@Component({
  selector: 'app-triggers',
  imports: [
    RouterLink,
    RouterOutlet,
    NgIcon,
    HlmButton,
    HlmEmptyImports,
    ErrorState,
    ListAndPageFrame,
    ListSkeleton,
    PlacePage,
    Segmented,
    TriggerRow,
    ViewerNotice,
    ...FIND,
    ...ROWS,
  ],
  providers: [provideIcons({ lucidePlus, lucideSparkles, lucideZap })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id() ?? '';
    @let beside = at.beside() && !!at.openId();
    @let small = phone() || beside;
    <app-list-and-page [at]="at">
      <app-place-page list id="triggers" [beside]="beside">
        @if (all().length > 0) {
          <app-find-button pageActions label="Find a trigger" [(open)]="finding" [(q)]="query" />
        }
        @if (member()) {
          <a
            hlmBtn
            pageActions
            data-testid="new-trigger"
            [variant]="small ? 'ghost' : 'default'"
            [size]="small ? 'icon' : 'default'"
            [class]="small ? 'text-primary text-xl' : ''"
            [attr.aria-label]="small ? 'New trigger' : null"
            [routerLink]="['/c', companyId, 'triggers', 'new']"
          >
            <ng-icon name="lucidePlus" aria-hidden="true" />
            @if (!small) {
              New trigger
            }
          </a>
        }
        @if (all().length > 0) {
          <ng-container pageBar>
            <app-segmented
              scroll
              inputId="triggers-shown"
              label="Which triggers"
              [options]="shownOptions()"
              [value]="shown() ?? ''"
              (valueChange)="setShown($event)"
            />
            <app-find label="Find a trigger" [open]="finding()" [(q)]="query" />
          </ng-container>
        }

        @if (viewer()) {
          <app-viewer-notice class="block max-md:p-4" place="triggers" />
        }
        @if (triggers.isLoading() && !triggers.hasValue()) {
          <app-list-skeleton class="max-md:p-4" [rows]="5" />
        } @else if (triggers.error(); as error) {
          <app-error-state
            class="block max-md:p-4"
            heading="Couldn't load triggers"
            [error]="error"
            (retry)="triggers.reload()"
          />
        } @else if (all().length === 0) {
          <div hlmEmpty data-testid="triggers-empty">
            <div hlmEmptyHeader>
              <div hlmEmptyMedia variant="icon">
                <ng-icon name="lucideZap" aria-hidden="true" />
              </div>
              <div hlmEmptyTitle>Nothing starts by itself yet</div>
              <p hlmEmptyDescription>
                A trigger starts an agent when an issue changes, someone writes in a channel, or at
                a time you choose. You see the triggers you made and those of your teams.
              </p>
            </div>
            @if (member()) {
              <div hlmEmptyContent>
                <a hlmBtn [routerLink]="['/c', companyId, 'triggers', 'new']">
                  <ng-icon name="lucideSparkles" aria-hidden="true" />
                  Describe it to the Setup assistant
                </a>
                <a hlmBtn variant="outline" [routerLink]="['/c', companyId, 'triggers', 'new']"
                  >Set it up yourself</a
                >
              </div>
            }
          </div>
        } @else if (groups().length === 0) {
          <p
            class="text-muted-foreground px-4 py-10 text-center text-sm"
            data-testid="triggers-none"
          >
            {{ query().trim() ? 'No trigger matches your search.' : noneText() }}
          </p>
        } @else {
          <app-sheet>
            @for (group of groups(); track group.heading) {
              <app-row-group [heading]="group.heading" [count]="group.triggers.length">
                @for (t of group.triggers; track t.id) {
                  <li [attr.data-testid]="'trigger-' + t.id">
                    <app-trigger-row
                      keepQuery
                      [companyId]="companyId"
                      [trigger]="t"
                      [ask]="asks().get(t.id) ?? null"
                      [selected]="at.openId() === t.id"
                    />
                  </li>
                }
              </app-row-group>
            }
          </app-sheet>
        }
      </app-place-page>
      <router-outlet />
    </app-list-and-page>
  `,
})
export class Triggers {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly inbox = inject(InboxCounts);
  protected readonly current = inject(CurrentCompany);
  protected readonly at = listAndPage('triggerId');
  protected readonly phone = mediaQuery(PHONE_SCREEN);

  /** `?status=NEEDS_YOU|ACTIVE|PAUSED` narrows the list. */
  readonly status = input<string | undefined>(undefined);

  protected readonly query = signal('');
  /** On a phone the search opens under the filters. */
  protected readonly finding = signal(false);
  protected readonly shown = computed<Shown | undefined>(() => {
    const s = this.status();
    return s === 'NEEDS_YOU' || s === 'ACTIVE' || s === 'PAUSED' ? s : undefined;
  });
  /** A member who may work: a Viewer starts and edits nothing (ADR-0077). */
  protected readonly member = computed(() => mayWork(this.current.access()));
  protected readonly viewer = computed(() => isViewer(this.current.access()));

  protected readonly triggers = resource({
    params: () => (this.at.seen() ? this.current.id() : undefined),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listTriggers, { companyId, limit: 100, cursor })),
  });
  protected readonly all = computed<readonly TriggerSummary[]>(() =>
    this.triggers.hasValue() ? this.triggers.value() : [],
  );
  protected readonly asks = computed(() => triggerAsks(this.inbox.items()));

  protected readonly shownOptions = computed<readonly SegmentedOption[]>(() => {
    const all = this.all();
    const needs = all.filter((t) => this.asks().has(t.id)).length;
    const paused = all.filter((t) => t.status === 'PAUSED').length;
    const option = (value: Shown | '', label: string, n: number): SegmentedOption => ({
      value,
      label,
      count: n ? String(n) : undefined,
    });
    return [
      option('', 'All', all.length),
      option('NEEDS_YOU', 'Needs you', needs),
      option('ACTIVE', 'Active', all.length - paused),
      option('PAUSED', 'Paused', paused),
    ];
  });

  protected readonly groups = computed<readonly Group[]>(() => {
    const shown = this.shown();
    const asks = this.asks();
    const query = this.query().trim();
    const matching = this.all().filter(
      (t) =>
        (shown === 'NEEDS_YOU' ? asks.has(t.id) : !shown || t.status === shown) &&
        (!query ||
          matchesSearch(query, [
            t.name,
            t.agentName,
            t.authorName,
            t.teamName,
            sourceText(t.source, t.systemName),
            t.sentence,
          ])),
    );
    const groups: Group[] = [
      {
        heading: 'Needs you',
        triggers: matching.filter((t) => asks.has(t.id)),
      },
      {
        heading: 'Active',
        triggers: matching.filter((t) => !asks.has(t.id) && t.status === 'ACTIVE'),
      },
      {
        heading: 'Paused',
        triggers: matching.filter((t) => !asks.has(t.id) && t.status === 'PAUSED'),
      },
    ];
    return groups.filter((g) => g.triggers.length > 0);
  });

  protected readonly noneText = computed(() => {
    switch (this.shown()) {
      case 'NEEDS_YOU':
        return 'No trigger needs you now.';
      case 'PAUSED':
        return 'No trigger is paused.';
      default:
        return 'No trigger is active.';
    }
  });

  constructor() {
    const changes = inject(ListChanges);
    effect(() => {
      if (!changes.count('triggers')) return;
      untracked(() => {
        this.triggers.reload();
        this.inbox.refresh();
      });
    });
  }

  protected setShown(value: string): void {
    void this.router.navigate([], {
      queryParams: { status: value || null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
