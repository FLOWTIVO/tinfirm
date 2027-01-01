import { computed, inject, Injectable } from '@angular/core';
import { CurrentCompany } from '../core/current-company';
import { menuOf, pagesOf, type Place, placeById, placeLink } from '../core/places';
import { Session } from '../core/session';

/** A place in the menu, with the link of its first page that the reader sees. */
export interface MenuItem {
  readonly place: Place;
  readonly link: string[];
}

/** What the reader's menu holds (ADR-0146): of the sidebar, and of a phone's bar and "More". */
@Injectable({ providedIn: 'root' })
export class Menu {
  private readonly current = inject(CurrentCompany);
  private readonly session = inject(Session);

  /** Work and the company's setup, and the server's own pages for who runs it. */
  readonly groups = computed(() => {
    const companyId = this.current.navTargetId();
    const access = this.current.navAccess();
    const company = companyId
      ? menuOf(access).map(({ id, label, places }) => ({
          id: id as string,
          label,
          items: places.map(({ place, path }): MenuItem => ({
            place,
            link: placeLink(path, companyId),
          })),
        }))
      : [];
    const place = placeById('instance');
    const server = {
      id: 'tinfirm',
      label: 'Tinfirm',
      items: [{ place, link: placeLink(place.pages[0].path, companyId) }],
    };
    return this.session.isInstanceAdmin() ? [...company, server] : company;
  });

  private readonly you = computed(() =>
    pagesOf(placeById('you'), this.current.navAccess(), !!this.current.navTargetId()),
  );
  /** The reader's own pages, under their name. */
  readonly youLink = computed(() => placeLink(this.you()[0].path, this.current.navTargetId()));
  /** What is there, in words: a Viewer has no accounts. */
  readonly youNote = computed(() =>
    this.you()
      .map((page) => page.label.toLowerCase())
      .join(', '),
  );
}
