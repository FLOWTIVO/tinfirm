import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideIdCard, lucidePlus } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { Api } from '../../../api/generated/api';
import { listServiceIdentities } from '../../../api/generated/functions';
import type { ServiceIdentity } from '../../../api/generated/models';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { listAndPage } from '../../../core/list-and-page';
import { ListChanges } from '../../../core/list-changes';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ListAndPageFrame } from '../../../shared/place/list-and-page-frame';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import { IdentityDialog } from './identity-dialog';
import { actsInLine, type IdentityStanding, identityState, identityUsers } from './identity-labels';

const PAGE_SIZE = 200;

const HEADINGS: readonly { readonly standing: IdentityStanding; readonly heading: string }[] = [
  { standing: 'NEEDS_YOU', heading: 'Needs you' },
  { standing: 'ACTIVE', heading: 'Active' },
  { standing: 'SUSPENDED', heading: 'Suspended' },
];

/**
 * The company's service accounts, as the web app calls service identities (the web plan §3 and §5;
 * ADR-0072, ADR-0146), for OWNER and ADMIN: accounts of the company rather than a person, which act
 * with what systems lend them and pay with their own budget. Those that borrow an account to sign in
 * again come first. The page is the parent of a service account's page, which opens beside it from
 * 90rem.
 */
@Component({
  selector: 'app-service-identities',
  imports: [
    RouterLink,
    RouterOutlet,
    NgIcon,
    HlmButton,
    HlmEmptyImports,
    ErrorState,
    IdentityDialog,
    ListAndPageFrame,
    ListSkeleton,
    PlacePage,
    ...ROWS,
  ],
  providers: [provideIcons({ lucideIdCard, lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id() ?? '';
    @let beside = at.beside() && !!at.openId();
    @let small = phone() || beside;
    <app-list-and-page [at]="at">
      <app-place-page
        list
        id="systems"
        [beside]="beside"
        [heading]="beside ? 'Service accounts' : undefined"
      >
        <button
          hlmBtn
          pageActions
          type="button"
          data-testid="new-identity"
          [variant]="small ? 'ghost' : 'default'"
          [size]="small ? 'icon' : 'default'"
          [class]="small ? 'text-primary text-xl' : ''"
          [attr.aria-label]="small ? 'New service account' : null"
          (click)="dialogOpen.set(true)"
        >
          <ng-icon name="lucidePlus" aria-hidden="true" />
          @if (!small) {
            New service account
          }
        </button>

        @if (identities.isLoading() && !identities.hasValue()) {
          <app-list-skeleton class="max-md:p-4" [rows]="4" />
        } @else if (identities.error(); as error) {
          <app-error-state
            class="block max-md:p-4"
            heading="Couldn't load the service accounts"
            [error]="error"
            (retry)="identities.reload()"
          />
        } @else if (groups().length === 0) {
          <div hlmEmpty data-testid="identities-empty">
            <div hlmEmptyHeader>
              <div hlmEmptyMedia variant="icon">
                <ng-icon name="lucideIdCard" aria-hidden="true" />
              </div>
              <div hlmEmptyTitle>No service account yet</div>
              <p hlmEmptyDescription>
                It acts and pays for the company, so that a trigger does not depend on one person’s
                account.
              </p>
            </div>
            <div hlmEmptyContent>
              <button hlmBtn type="button" (click)="dialogOpen.set(true)">
                <ng-icon name="lucidePlus" aria-hidden="true" />
                New service account
              </button>
            </div>
          </div>
        } @else {
          <app-sheet>
            @for (group of groups(); track group.standing) {
              <app-row-group
                [heading]="group.heading"
                [count]="group.listed.length"
                [attr.data-testid]="'identities-' + group.standing"
              >
                @for (item of group.listed; track item.identity.id) {
                  @let si = item.identity;
                  @let st = item.state;
                  <li class="[--row-meta:11rem] [--row-note:20rem]">
                    <a
                      app-row
                      queryParamsHandling="merge"
                      [attr.data-testid]="'identity-row-' + si.name"
                      [heading]="si.name"
                      [off]="st.standing === 'SUSPENDED'"
                      [selected]="at.openId() === si.id"
                      [routerLink]="['/c', companyId, 'service-identities', si.id]"
                    >
                      <app-tile
                        rowLead
                        icon="lucideIdCard"
                        [off]="st.standing === 'SUSPENDED'"
                        [tone]="st.tone === 'human' ? 'human' : undefined"
                      />
                      <span rowOver>{{ si.description }}</span>
                      <ng-container rowNote>
                        @if (st.standing === 'ACTIVE') {
                          <span data-testid="identity-note" [title]="item.acts">{{
                            item.acts
                          }}</span>
                        } @else {
                          <app-state data-testid="identity-state" [tone]="st.tone">{{
                            st.word
                          }}</app-state>
                          <span data-testid="identity-note" [title]="st.text">{{ st.text }}</span>
                        }
                      </ng-container>
                      <span rowMeta data-testid="identity-users" [title]="item.users">{{
                        item.users
                      }}</span>
                    </a>
                  </li>
                }
              </app-row-group>
            }
          </app-sheet>
        }
      </app-place-page>
      <router-outlet />
    </app-list-and-page>

    <app-identity-dialog [(open)]="dialogOpen" (saved)="onCreated($event)" />
  `,
})
export class ServiceIdentities {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  protected readonly current = inject(CurrentCompany);
  protected readonly at = listAndPage('principalId');
  protected readonly phone = mediaQuery(PHONE_SCREEN);

  protected readonly dialogOpen = signal(false);

  protected readonly identities = resource({
    params: () => (this.at.seen() ? this.current.id() : undefined),
    loader: ({ params: companyId }) =>
      loadAll((cursor) =>
        this.api.invoke(listServiceIdentities, { companyId, limit: PAGE_SIZE, cursor }),
      ),
  });

  protected readonly groups = computed(() => {
    const listed = (this.identities.hasValue() ? this.identities.value() : []).map((identity) => ({
      identity,
      state: identityState(identity),
      acts: actsInLine(identity.actsIn),
      users: identity.userGroups?.length
        ? `Used by ${identityUsers(identity)}`
        : 'Used by the Owner only',
    }));
    return HEADINGS.map((h) => ({
      ...h,
      listed: listed.filter((l) => l.state.standing === h.standing),
    })).filter((group) => group.listed.length > 0);
  });

  constructor() {
    const changes = inject(ListChanges);
    effect(() => {
      if (!changes.count('service-accounts')) return;
      untracked(() => this.identities.reload());
    });
  }

  /** Its page opens: what it acts with comes next. */
  protected onCreated(identity: ServiceIdentity): void {
    this.identities.reload();
    void this.router.navigate(['/c', this.current.id(), 'service-identities', identity.id]);
  }
}
