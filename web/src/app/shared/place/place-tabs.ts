import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CurrentCompany } from '../../core/current-company';
import { currentUrl } from '../../core/current-url';
import { pagesOf, placeById, type PlaceId, placeLink, placeOf } from '../../core/places';

/**
 * The pages of a place (ADR-0146) as links under its title, the open one underlined in green; of
 * equal room on a phone. Nothing where the caller sees one page alone.
 */
@Component({
  selector: 'app-place-tabs',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block shrink-0 empty:hidden' },
  template: `
    @if (pages().length > 1) {
      <nav
        class="max-md:bg-card flex overflow-x-auto border-b max-md:border-t max-md:px-2 md:gap-5.5"
        data-testid="place-tabs"
        [attr.aria-label]="place().label"
      >
        @for (page of pages(); track page.path) {
          <a
            class="text-muted-foreground hover:text-foreground aria-[current=page]:text-foreground aria-[current=page]:border-primary focus-visible:ring-ring/50 inline-flex h-11 items-center justify-center border-b-2 border-transparent text-sm font-semibold whitespace-nowrap outline-none focus-visible:ring-3 focus-visible:ring-inset max-md:flex-auto max-md:px-2 md:h-10"
            [attr.aria-current]="page.path === open() ? 'page' : null"
            [attr.data-page]="page.path"
            [routerLink]="page.link"
            >{{ page.label }}</a
          >
        }
      </nav>
    }
  `,
})
export class PlaceTabs {
  private readonly current = inject(CurrentCompany);

  readonly id = input.required<PlaceId>();

  protected readonly place = computed(() => placeById(this.id()));
  private readonly url = currentUrl();
  protected readonly open = computed(() => placeOf(this.url())?.page?.path);
  protected readonly pages = computed(() => {
    // The reader's own pages and the server's are of no company: theirs are the menu's.
    const here = this.current.id();
    const companyId = here ?? this.current.navTargetId();
    const access = here ? this.current.access() : this.current.navAccess();
    return pagesOf(this.place(), access, !!companyId).map((page) => ({
      ...page,
      link: placeLink(page.path, companyId),
    }));
  });
}
