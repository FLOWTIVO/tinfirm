import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus, lucideServer } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { CurrentCompany } from '../../../core/current-company';
import { listAndPage } from '../../../core/list-and-page';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { can, isMember } from '../../../core/permissions';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ListAndPageFrame } from '../../../shared/place/list-and-page-frame';
import { Notice } from '../../../shared/place/notice';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import { RegisterRunnerHostDialog } from '../../../shared/runner-hosts/register-runner-host-dialog';
import {
  hostKind,
  hostRuns,
  type HostStanding,
  hostState,
  takesTurns,
} from '../../../shared/runner-hosts/runner-host-view';
import { CompanyHosts } from './company-hosts';

const HEADINGS: readonly { readonly standing: HostStanding; readonly heading: string }[] = [
  { standing: 'NEEDS_YOU', heading: 'Needs you' },
  { standing: 'ONLINE', heading: 'Online' },
  { standing: 'OFFLINE', heading: 'Offline' },
];

/**
 * The company's runner hosts (plan §5, ADR-0146), a tab of Systems for OWNER and ADMIN: those that
 * take no runs first, then those online with their runs now, then those offline and since when;
 * each opens its page, beside the list on a wide screen. It says when none takes turns, and adds
 * one, its token shown once. A member's own hosts are under You, Accounts.
 */
@Component({
  selector: 'app-runner-hosts',
  imports: [
    ErrorState,
    HlmButton,
    HlmEmptyImports,
    ListAndPageFrame,
    ListSkeleton,
    NgIcon,
    Notice,
    PlacePage,
    RegisterRunnerHostDialog,
    RouterLink,
    RouterOutlet,
    ...ROWS,
  ],
  providers: [CompanyHosts, provideIcons({ lucidePlus, lucideServer })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id() ?? '';
    @let beside = at.beside() && !!at.openId();
    @let small = phone() || beside;
    @let hosts = company.all;
    <app-list-and-page [at]="at">
      <app-place-page
        list
        id="systems"
        [beside]="beside"
        [heading]="beside ? 'Runner hosts' : undefined"
      >
        @if (canManage()) {
          <button
            hlmBtn
            pageActions
            type="button"
            data-testid="open-register-host"
            [variant]="small ? 'ghost' : 'default'"
            [size]="small ? 'icon' : 'default'"
            [class]="small ? 'text-primary text-xl' : ''"
            [attr.aria-label]="small ? 'Add a runner host' : null"
            (click)="registerOpen.set(true)"
          >
            <ng-icon name="lucidePlus" aria-hidden="true" />
            @if (!small) {
              Add a runner host
            }
          </button>
        }

        @if (hosts.firstLoad()) {
          <app-list-skeleton class="max-md:p-4" [rows]="3" />
        } @else if (hosts.failed()) {
          <app-error-state
            class="block max-md:p-4"
            heading="Couldn't load the runner hosts"
            [error]="hosts.error()"
            [messages]="{ 'status:403': 'Only owners and admins see the company’s runner hosts.' }"
            (retry)="hosts.retry()"
          />
        } @else if (groups().length === 0) {
          <div hlmEmpty data-testid="hosts-empty">
            <div hlmEmptyHeader>
              <div hlmEmptyMedia variant="icon">
                <ng-icon name="lucideServer" aria-hidden="true" />
              </div>
              <div hlmEmptyTitle>No runner host yet</div>
              <p hlmEmptyDescription>
                Agents need a machine to work on, and nothing a budget pays for runs without one.
                Any Linux machine with Docker will do.
              </p>
            </div>
            @if (canManage()) {
              <div hlmEmptyContent>
                <button hlmBtn type="button" (click)="registerOpen.set(true)">
                  <ng-icon name="lucidePlus" aria-hidden="true" />
                  Add a runner host
                </button>
              </div>
            }
          </div>
        } @else {
          @if (noneTakesTurns()) {
            <app-notice
              tone="human"
              class="max-md:mx-4 max-md:mt-3.5"
              data-testid="none-takes-turns"
              heading="No host takes runs now"
            >
              What a budget pays for waits until a host is online, is not stopping and reports no
              problem.
            </app-notice>
          } @else if (phone()) {
            <p class="text-muted-foreground px-4 pt-3 text-[0.8125rem]">
              Machines that run the agents’ work.
            </p>
          }
          <app-sheet>
            @for (group of groups(); track group.standing) {
              <app-row-group
                [heading]="group.heading"
                [count]="group.hosts.length"
                [attr.data-testid]="'hosts-' + group.standing"
              >
                @for (item of group.hosts; track item.host.id) {
                  @let h = item.host;
                  <li class="[--row-note:20rem]" [attr.data-host]="h.name">
                    <a
                      app-row
                      queryParamsHandling="merge"
                      [attr.data-testid]="'host-row-' + h.name"
                      [heading]="h.name"
                      [off]="!h.online"
                      [selected]="at.openId() === h.id"
                      [routerLink]="['/c', companyId, 'runner-hosts', h.id]"
                    >
                      <app-tile
                        rowLead
                        icon="lucideServer"
                        [off]="!h.online"
                        [tone]="item.state.tone === 'human' ? 'human' : undefined"
                      />
                      <span rowOver>{{ item.kind }}</span>
                      <ng-container rowNote>
                        @if (item.state.tone !== 'good') {
                          <app-state data-testid="host-state" [tone]="item.state.tone">{{
                            item.state.word
                          }}</app-state>
                        }
                        <span data-testid="host-note" [title]="item.state.text">{{
                          item.state.text
                        }}</span>
                      </ng-container>
                      <span rowMeta>{{ h.online ? item.runs : '' }}</span>
                    </a>
                  </li>
                }
              </app-row-group>
            }
          </app-sheet>
        }
        @if (hasOwnHosts() && !beside && !hosts.firstLoad()) {
          <p
            class="text-muted-foreground text-[0.8125rem] max-md:border-t max-md:px-4 max-md:py-3.5"
            data-testid="own-hosts"
          >
            Your own runner hosts, which run only your work, are under
            <a
              class="text-primary font-semibold underline-offset-2 hover:underline"
              [routerLink]="['/c', companyId, 'accounts']"
              >You, Accounts</a
            >.
          </p>
        }
      </app-place-page>
      <router-outlet />
    </app-list-and-page>

    @if (companyId) {
      <app-register-runner-host-dialog
        scope="COMPANY"
        [(open)]="registerOpen"
        [companyId]="companyId"
        (registered)="hosts.refresh()"
      />
    }
  `,
})
export class RunnerHosts {
  protected readonly current = inject(CurrentCompany);
  protected readonly company = inject(CompanyHosts);
  protected readonly at = listAndPage('hostId');
  protected readonly phone = mediaQuery(PHONE_SCREEN);

  protected readonly canManage = computed(() => can.manageRunnerHosts(this.current.access()));
  /** An admin who is also a member has hosts of their own, under You, Accounts. */
  protected readonly hasOwnHosts = computed(() => isMember(this.current.access()));
  protected readonly registerOpen = signal(false);

  protected readonly groups = computed(() => {
    const listed = this.company.hosts().map((host) => ({
      host,
      state: hostState(host),
      kind: hostKind(host),
      runs: hostRuns(host),
    }));
    return HEADINGS.map((h) => ({
      ...h,
      hosts: listed.filter((item) => item.state.standing === h.standing),
    })).filter((group) => group.hosts.length > 0);
  });
  /** There are hosts, and none takes turns now. */
  protected readonly noneTakesTurns = computed(
    () => this.company.hosts().length > 0 && !this.company.hosts().some(takesTurns),
  );

  constructor() {
    // An address of before the hosts had pages: "#host-…" named the card of one.
    const router = inject(Router);
    const fragment = toSignal(inject(ActivatedRoute).fragment);
    effect(() => {
      const hostId = /^host-(.+)$/.exec(fragment() ?? '')?.[1];
      const companyId = this.current.id();
      if (!hostId || !companyId) return;
      untracked(
        () => void router.navigate(['/c', companyId, 'runner-hosts', hostId], { replaceUrl: true }),
      );
    });
  }
}
