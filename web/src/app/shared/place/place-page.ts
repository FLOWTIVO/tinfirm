import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowLeft } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { placeById, type PlaceId } from '../../core/places';
import { PlaceTabs } from './place-tabs';

/**
 * A page of a place (ADR-0146), a screen of its own: the place's title with its actions
 * (`pageActions`), its tabs, a row of filters (`pageBar`), and what scrolls. On a phone what scrolls
 * is one white sheet from edge to edge, or the ground for cards (`ground`); on a wider screen the
 * content brings its sheets (`app-sheet`).
 *
 * `beside`: a page of the list is open and the list stands beside it (`core/list-and-page`), narrow,
 * without the tabs. The page's route says `data: { screen: 'list' }`.
 */
@Component({
  selector: 'app-place-page',
  imports: [HlmButton, NgIcon, PlaceTabs, RouterLink],
  providers: [provideIcons({ lucideArrowLeft })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: '@container flex min-h-0 min-w-0 flex-1 flex-col',
    '[class]':
      "beside() ? 'px-3 py-3' : 'mx-auto w-full max-w-[1128px] md:px-6 md:pt-4' + (wide() ? ' md:max-w-[1400px]' : '')",
  },
  template: `
    <div class="flex h-14 shrink-0 items-center gap-2 ps-4 pe-2 md:px-0">
      @if (back(); as to) {
        <a
          hlmBtn
          variant="ghost"
          size="icon"
          class="-ms-2 shrink-0 text-xl"
          data-testid="place-back"
          [attr.aria-label]="'Back to ' + backLabel()"
          [title]="backLabel()"
          [routerLink]="to"
        >
          <ng-icon name="lucideArrowLeft" aria-hidden="true" />
        </a>
      }
      <h1
        class="min-w-0 flex-1 truncate text-2xl leading-9 font-bold tracking-tight"
        [class.md:text-lg]="beside()"
      >
        {{ heading() ?? place().label }}
      </h1>
      <ng-content select="[pageActions]" />
    </div>
    @if (!beside() && tabs()) {
      <app-place-tabs class="md:pb-3.5" [id]="id()" [needs]="needs()" />
    }
    <div
      class="flex shrink-0 flex-wrap items-center gap-2.5 py-2.5 empty:hidden max-md:px-4 md:pt-0 md:pb-3"
    >
      <ng-content select="[pageBar]" />
    </div>
    <div
      class="relative min-h-0 flex-1 overflow-y-auto overscroll-contain md:pb-6"
      data-testid="page-body"
      [class]="ground() ? 'max-md:p-4' : 'max-md:bg-card max-md:border-t'"
    >
      <div class="flex flex-col md:gap-4" [class.gap-4]="ground()">
        <ng-content />
      </div>
    </div>
  `,
})
export class PlacePage {
  readonly id = input.required<PlaceId>();
  /** The title, where it is not the place's name. */
  readonly heading = input<string>();
  /** The way back of a list that is reached from another page, and where it leads, in words. */
  readonly back = input<readonly unknown[]>();
  readonly backLabel = input('');
  readonly beside = input(false, { transform: booleanAttribute });
  /** A page under one of the place's pages has no tabs. */
  readonly tabs = input(true);
  /** How much on a page of the place needs someone, by the page's path. */
  readonly needs = input<Readonly<Record<string, number>>>({});
  /** Takes more room than a list of rows needs. */
  readonly wide = input(false);
  /** On a phone the content is cards on the ground, rather than one white sheet. */
  readonly ground = input(false);

  protected readonly place = computed(() => placeById(this.id()));
}
