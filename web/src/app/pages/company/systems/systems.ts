import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  resource,
  untracked,
} from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlug, lucidePlus } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { Api } from '../../../api/generated/api';
import { listSystems, listTriggers } from '../../../api/generated/functions';
import type { ExternalSystem } from '../../../api/generated/models';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { InboxCounts } from '../../../core/inbox-counts';
import { KillSwitchState } from '../../../core/kill-switch-state';
import { listAndPage } from '../../../core/list-and-page';
import { ListChanges } from '../../../core/list-changes';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { managesCompany } from '../../../core/permissions';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ListAndPageFrame } from '../../../shared/place/list-and-page-frame';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import { SystemRow } from './system-row';
import {
  standingOf,
  systemAsks,
  type SystemStanding,
  systemState,
  type SystemState,
} from './system-state';

const PAGE_SIZE = 200;

/** A system with how it stands. */
interface Listed {
  readonly system: ExternalSystem;
  readonly state: SystemState;
  readonly standing: SystemStanding;
}

const HEADINGS: readonly { readonly standing: SystemStanding; readonly heading: string }[] = [
  { standing: 'NEEDS_YOU', heading: 'Needs you' },
  { standing: 'WORKING', heading: 'Working' },
  { standing: 'PAUSED', heading: 'Paused' },
];

/**
 * The company's systems (the web plan §5, Systems; ADR-0146), for OWNER and ADMIN: trackers, code
 * hosts, MCP servers, chats, webhooks and feeds, and the reader's own MCP servers. Those that need
 * somebody come first: tools to confirm, an account to sign in again, a system that does not answer.
 * The page is the parent of a system's page, which opens beside it from 90rem; a member who opens
 * their own MCP server from Accounts gets that page alone.
 */
@Component({
  selector: 'app-systems',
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
    SystemRow,
    ...ROWS,
  ],
  providers: [provideIcons({ lucidePlug, lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id() ?? '';
    @let beside = at.beside() && !!at.openId();
    @let small = phone() || beside;
    <app-list-and-page [at]="at">
      <app-place-page list id="systems" [beside]="beside">
        <a
          hlmBtn
          pageActions
          data-testid="add-system"
          [variant]="small ? 'ghost' : 'default'"
          [size]="small ? 'icon' : 'default'"
          [class]="small ? 'text-primary text-xl' : ''"
          [attr.aria-label]="small ? 'Add a system' : null"
          [routerLink]="['/c', companyId, 'systems', 'new']"
        >
          <ng-icon name="lucidePlus" aria-hidden="true" />
          @if (!small) {
            Add a system
          }
        </a>
        @if (listed().length > 0 && (beside || shown())) {
          <app-segmented
            scroll
            pageBar
            inputId="systems-shown"
            label="Which systems"
            [options]="shownOptions()"
            [value]="shown() ?? ''"
            (valueChange)="setShown($event)"
          />
        }

        @if (systems.isLoading() && !systems.hasValue()) {
          <app-list-skeleton class="max-md:p-4" [rows]="5" />
        } @else if (systems.error(); as error) {
          <app-error-state
            class="block max-md:p-4"
            heading="Couldn't load the systems"
            [error]="error"
            (retry)="systems.reload()"
          />
        } @else if (listed().length === 0) {
          <div hlmEmpty data-testid="systems-empty">
            <div hlmEmptyHeader>
              <div hlmEmptyMedia variant="icon">
                <ng-icon name="lucidePlug" aria-hidden="true" />
              </div>
              <div hlmEmptyTitle>No system yet</div>
              <p hlmEmptyDescription>
                Connect the tracker, the code host, the chat or the MCP servers your agents should
                work with.
              </p>
            </div>
            <div hlmEmptyContent>
              <a hlmBtn [routerLink]="['/c', companyId, 'systems', 'new']">
                <ng-icon name="lucidePlus" aria-hidden="true" />
                Add a system
              </a>
            </div>
          </div>
        } @else if (groups().length === 0) {
          <p
            class="text-muted-foreground px-4 py-10 text-center text-sm"
            data-testid="systems-none"
          >
            {{ shown() === 'PAUSED' ? 'No system is paused.' : 'No system needs you now.' }}
          </p>
        } @else {
          <app-sheet>
            @for (group of groups(); track group.standing) {
              <app-row-group
                [heading]="group.heading"
                [count]="group.listed.length"
                [attr.data-testid]="'systems-' + group.standing"
              >
                @for (item of group.listed; track item.system.id) {
                  <li>
                    <app-system-row
                      keepQuery
                      [companyId]="companyId"
                      [system]="item.system"
                      [state]="item.state"
                      [triggers]="triggersOn(item.system.id)"
                      [selected]="at.openId() === item.system.id"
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
export class Systems {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly inbox = inject(InboxCounts);
  private readonly killSwitches = inject(KillSwitchState);
  protected readonly current = inject(CurrentCompany);
  private readonly manages = computed(() => managesCompany(this.current.access()));
  protected readonly at = listAndPage('systemId', { lists: () => this.manages() });
  protected readonly phone = mediaQuery(PHONE_SCREEN);

  /** `?status=NEEDS_YOU|PAUSED` narrows the list. */
  readonly status = input<string | undefined>(undefined);
  protected readonly shown = computed<SystemStanding | undefined>(() => {
    const s = this.status();
    return s === 'NEEDS_YOU' || s === 'PAUSED' ? s : undefined;
  });

  protected readonly systems = resource({
    params: () => (this.at.seen() ? this.current.id() : undefined),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listSystems, { companyId, limit: PAGE_SIZE, cursor })),
  });
  /** What a wide list says of a chat, a webhook or a feed: how many triggers start on it. */
  private readonly triggers = resource({
    params: () =>
      this.at.seen() && !this.phone() && this.listed().length ? this.current.id() : undefined,
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listTriggers, { companyId, limit: 100, cursor })),
  });

  protected readonly listed = computed<readonly Listed[]>(() => {
    if (!this.systems.hasValue()) return [];
    const asks = systemAsks(this.inbox.items());
    const switches = this.killSwitches.switches;
    const pauses = switches.hasValue() ? (switches.value()?.switches ?? []) : [];
    return this.systems.value().map((system) => {
      const pause = pauses.find((k) => k.kind === 'SYSTEM_PAUSED' && k.targetId === system.id);
      const state = systemState(system, asks.get(system.id), pause);
      return { system, state, standing: standingOf(state) };
    });
  });

  protected readonly groups = computed(() => {
    const shown = this.shown();
    return HEADINGS.filter((h) => !shown || h.standing === shown)
      .map((h) => ({ ...h, listed: this.listed().filter((l) => l.standing === h.standing) }))
      .filter((group) => group.listed.length > 0);
  });

  protected readonly shownOptions = computed<readonly SegmentedOption[]>(() => {
    const count = (standing: SystemStanding) =>
      this.listed().filter((l) => l.standing === standing).length;
    const option = (value: string, label: string, n: number): SegmentedOption => ({
      value,
      label,
      count: n ? String(n) : undefined,
    });
    return [
      option('', 'All', this.listed().length),
      option('NEEDS_YOU', 'Needs you', count('NEEDS_YOU')),
      option('PAUSED', 'Paused', count('PAUSED')),
    ];
  });

  constructor() {
    const changes = inject(ListChanges);
    effect(() => {
      if (!changes.count('systems')) return;
      untracked(() => {
        this.systems.reload();
        this.inbox.refresh();
      });
    });
  }

  protected triggersOn(systemId: string): number | null {
    return this.triggers.hasValue()
      ? this.triggers.value().filter((t) => t.systemId === systemId).length
      : null;
  }

  protected setShown(value: string): void {
    void this.router.navigate([], {
      queryParams: { status: value || null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
