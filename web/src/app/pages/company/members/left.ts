import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideUserCheck } from '@ng-icons/lucide';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { CurrentCompany } from '../../../core/current-company';
import { listAndPage } from '../../../core/list-and-page';
import { ErrorState } from '../../../shared/error-state';
import { formatDay } from '../../../shared/labels';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ListAndPageFrame } from '../../../shared/place/list-and-page-frame';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import { needsPhrase } from './departure-view';
import { MembersData } from './members-data';

/**
 * People › Left (ADR-0146): the members who left and whose checklist is open (the package 6
 * contract, §5.5), each with how much of what they ran still needs someone. One opens as a page
 * beside the list; closing its checklist takes it off.
 */
@Component({
  selector: 'app-left',
  imports: [
    ErrorState,
    HlmEmptyImports,
    ListAndPageFrame,
    ListSkeleton,
    NgIcon,
    PlacePage,
    ROWS,
    RouterLink,
    RouterOutlet,
  ],
  providers: [MembersData, provideIcons({ lucideUserCheck })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-list-and-page [at]="at">
      <app-place-page
        list
        id="people"
        [heading]="beside() ? 'Left' : undefined"
        [beside]="beside()"
        [needs]="data.needs()"
      >
        @if (data.left.error()) {
          <app-error-state
            class="block max-md:p-4"
            [error]="data.left.error()"
            heading="Couldn’t load who left"
            (retry)="data.left.reload()"
          />
        } @else if (!data.left.hasValue()) {
          <app-list-skeleton [rows]="2" />
        } @else if (rows().length === 0) {
          <app-sheet>
            <div hlmEmpty data-testid="nobody-left">
              <div hlmEmptyHeader>
                <div hlmEmptyMedia variant="icon">
                  <ng-icon name="lucideUserCheck" aria-hidden="true" />
                </div>
                <div hlmEmptyTitle>Nothing waits</div>
                <p hlmEmptyDescription>
                  Everything that someone who left ran has someone else, or ended with them.
                </p>
              </div>
            </div>
          </app-sheet>
        } @else {
          <app-sheet class="max-md:border-b">
            <ul class="divide-y" aria-label="Who left" data-testid="left-list">
              @for (row of rows(); track row.principalId) {
                <li>
                  <a
                    app-row
                    [heading]="row.name"
                    [selected]="beside() && at.openId() === row.principalId"
                    [routerLink]="['/c', current.id(), 'left', row.principalId]"
                  >
                    <app-tile rowLead off [person]="row.name" />
                    <span rowNote>
                      <app-state [tone]="row.tone">{{ row.needs }}</app-state>
                      <span class="@2xl:hidden">&nbsp;· left {{ row.day }}</span>
                    </span>
                    <span rowMeta>Left {{ row.day }}</span>
                  </a>
                </li>
              }
            </ul>
          </app-sheet>
          <p
            class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty max-md:px-4 max-md:py-3"
          >
            Nothing acts or pays as someone who left. They stand here until everything they ran has
            someone else.
          </p>
        }
      </app-place-page>
      <router-outlet />
    </app-list-and-page>
  `,
})
export class Left {
  protected readonly current = inject(CurrentCompany);
  protected readonly data = inject(MembersData);
  protected readonly at = listAndPage('principalId');
  protected readonly beside = computed(() => !!this.at.openId() && this.at.beside());

  constructor() {
    effect(() => {
      if (this.at.seen()) untracked(() => this.data.wantWaiting());
    });
  }

  protected readonly rows = computed(() =>
    this.data.departures().map((d) => {
      const waiting = this.data.waiting.of(d.principalId)?.value;
      const none = waiting === 0;
      return {
        ...d,
        day: formatDay(d.leftAt) ?? '',
        tone: none ? ('muted' as const) : ('human' as const),
        needs: none
          ? 'Ready to close'
          : waiting
            ? needsPhrase(waiting)
            : 'What they left needs someone',
      };
    }),
  );
}
