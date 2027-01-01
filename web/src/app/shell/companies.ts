import { computed, inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import type { Membership } from '../api/generated/models';
import { CurrentCompany } from '../core/current-company';
import { type CompanyAccess, ROLE_LABELS } from '../core/permissions';
import { pagesOf, placeLink, placeOf } from '../core/places';
import { Session } from '../core/session';

/** The reader's companies, for the switcher of the menu and the one of a phone. */
@Injectable({ providedIn: 'root' })
export class Companies {
  private readonly session = inject(Session);
  private readonly current = inject(CurrentCompany);
  private readonly router = inject(Router);

  /** The company the menu is of. */
  readonly name = computed(() => this.current.navName() ?? 'No company');
  /** What the reader is there. */
  readonly role = computed(() => {
    const access = this.current.navAccess();
    if (!this.current.navTargetId()) return '';
    if (access.role) return ROLE_LABELS[access.role];
    return access.instanceAdmin ? 'Instance admin' : '';
  });
  readonly all = computed(() =>
    this.session.memberships().map((membership) => ({
      membership,
      name: membership.companyName,
      letter: letterOf(membership.companyName),
      role: ROLE_LABELS[membership.role],
      current: membership.companyId === this.current.navTargetId(),
    })),
  );
  /** There is another one to go to, or the list of every company of the server. */
  readonly several = computed(
    () => this.session.memberships().length > 1 || this.session.isInstanceAdmin(),
  );

  /** Opens the same place in another company, when the reader sees it there, else the inbox. */
  switchTo({ companyId, role }: Membership): void {
    const access: CompanyAccess = { role, instanceAdmin: this.session.isInstanceAdmin() };
    const at = placeOf(this.router.url);
    const pages = at ? pagesOf(at.place, access).filter((page) => !page.path.startsWith('/')) : [];
    const page = pages.find((p) => p.path === at?.page?.path) ?? pages[0];
    void this.router.navigate(placeLink(page?.path ?? 'inbox', companyId));
  }

  openAll(): void {
    void this.router.navigate(['/admin/companies']);
  }
}

export function letterOf(company: string): string {
  return company.charAt(0).toUpperCase();
}
