import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBot, lucideMessageSquarePlus } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { Api } from '../../../api/generated/api';
import { listAgents } from '../../../api/generated/functions';
import type { AgentSummary } from '../../../api/generated/models';
import { CallerPrincipal } from '../../../core/caller-principal';
import { CurrentCompany } from '../../../core/current-company';
import { listAndPage } from '../../../core/list-and-page';
import { ListChanges } from '../../../core/list-changes';
import { pagedResource } from '../../../core/paged-resource';
import { canEditAgent, canUseAgent, isViewer, mayWork } from '../../../core/permissions';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { LoadMore } from '../../../shared/load-more';
import { FIND } from '../../../shared/place/find';
import { ListAndPageFrame } from '../../../shared/place/list-and-page-frame';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import type { Tone } from '../../../shared/place/state-text';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import { ViewerNotice } from '../../../shared/viewer-notice';
import { plural } from '../../../shared/words';
import { runtimesText } from './agent-labels';
import { NewAgentMenu } from './new-agent-menu';

const PAGE_SIZE = 100;

/** Which agents the list shows: those the reader may use, or all they see. */
export type AgentsShown = 'usable' | 'all';

const SHOWN: readonly SegmentedOption[] = [
  { value: 'usable', label: 'I can use' },
  { value: 'all', label: 'All I see' },
];

/** An agent as its row says it. */
interface AgentRow {
  readonly agent: AgentSummary;
  /** What the reader should know before they open it; most agents say nothing. */
  readonly state: { readonly id: string; readonly text: string; readonly tone: Tone } | null;
  /** The rest of the line: what it does. */
  readonly note: string;
  readonly talk: boolean;
}

/**
 * The agents (plan §4.3): those the reader may use, or all they see (their own, those shared with
 * their groups, and for OWNER and ADMIN every agent), with the open one beside them on a wide
 * screen. First come those with a new version for the reader to accept. A row says what the agent
 * does, whether it is paused or not shared with the reader and, to its editors, how many of its
 * skills have a newer version in the library (`skillUpdates`); it offers Talk to whoever may use
 * it. What else there is to do stands on the agent's page. Rights are the server's answers
 * (`usableByMe`, `editableByMe`).
 */
@Component({
  selector: 'app-agents',
  imports: [
    RouterLink,
    RouterOutlet,
    NgIcon,
    HlmButton,
    HlmEmptyImports,
    ErrorState,
    ...FIND,
    ListAndPageFrame,
    ListSkeleton,
    LoadMore,
    NewAgentMenu,
    PlacePage,
    ...ROWS,
    Segmented,
    ViewerNotice,
  ],
  providers: [provideIcons({ lucideBot, lucideMessageSquarePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id() ?? '';
    @let beside = !!at.openId();
    <app-list-and-page [at]="at">
      <app-place-page list id="agents" [beside]="beside">
        <ng-container pageActions>
          <app-find-button label="Find an agent" [outlined]="beside" [(open)]="finding" [(q)]="q" />
          @if (member()) {
            <app-new-agent-menu [companyId]="companyId" [compact]="beside" />
          }
        </ng-container>
        <ng-container pageBar>
          <app-segmented
            class="max-sm:w-full"
            inputId="agents-shown"
            label="Which agents"
            [options]="shownOptions"
            [value]="shown()"
            (valueChange)="setShown($event)"
          />
          <app-find label="Find an agent" [open]="finding()" [(q)]="q" />
        </ng-container>

        @if (viewer()) {
          <app-viewer-notice class="max-md:p-4 max-md:pb-0" place="agents" />
        }
        @if (agents.firstLoad()) {
          <app-sheet><app-list-skeleton class="block p-4" [rows]="5" /></app-sheet>
        } @else if (agents.failed()) {
          <app-error-state
            class="block max-md:p-4"
            [error]="agents.error()"
            heading="Couldn't load agents"
            (retry)="agents.retry()"
          />
        } @else if (agents.empty()) {
          <div hlmEmpty class="md:bg-card md:rounded-[14px] md:border" data-testid="agents-empty">
            <div hlmEmptyHeader>
              <div hlmEmptyMedia variant="icon">
                <ng-icon name="lucideBot" aria-hidden="true" />
              </div>
              <div hlmEmptyTitle>
                {{ shown() === 'usable' ? 'No agent is shared with you yet' : 'No agents yet' }}
              </div>
              <p hlmEmptyDescription>
                @if (shown() === 'usable') {
                  Make one of your own, or ask the owner of an agent to share it with you or your
                  group.
                } @else {
                  An agent is a role with instructions, the systems and tools it may use, and the
                  people it is shared with.
                }
              </p>
            </div>
            <div hlmEmptyContent>
              <div class="flex flex-wrap justify-center gap-2">
                @if (member()) {
                  <app-new-agent-menu main testId="first-agent" [companyId]="companyId" />
                }
                @if (shown() === 'usable') {
                  <button
                    hlmBtn
                    variant="outline"
                    type="button"
                    data-testid="show-all"
                    (click)="setShown('all')"
                  >
                    All I see
                  </button>
                }
              </div>
            </div>
          </div>
        } @else {
          <app-sheet>
            @for (group of groups(); track group.heading) {
              <app-row-group
                label="Agents"
                [heading]="group.heading"
                [count]="group.count"
                [attr.data-group]="group.id"
              >
                @for (row of group.rows; track row.agent.id) {
                  @let agent = row.agent;
                  <li
                    class="has-[[aria-current=page]]:bg-accent flex items-center"
                    [attr.data-testid]="'agent-' + agent.id"
                  >
                    <a
                      app-row
                      stacked
                      data-testid="agent-link"
                      queryParamsHandling="preserve"
                      [heading]="agent.name"
                      [off]="agent.status === 'PAUSED'"
                      [selected]="at.openId() === agent.id"
                      [routerLink]="['/c', companyId, 'agents', agent.id]"
                    >
                      <app-tile rowLead [agent]="agent.name" [off]="agent.status === 'PAUSED'" />
                      <ng-container rowNote>
                        @if (row.state; as state) {
                          <app-state [tone]="state.tone" [attr.data-testid]="state.id">{{
                            state.text
                          }}</app-state>
                        }
                        @if (row.note) {
                          <span data-testid="agent-note">{{ row.note }}</span>
                        }
                      </ng-container>
                      <span
                        rowMeta
                        class="text-muted-foreground grid w-80 grid-cols-[minmax(0,1fr)_7.5rem] gap-4 text-start"
                        data-testid="agent-meta"
                      >
                        <span class="truncate" title="What runs its turns, the first by default">{{
                          runtimes(agent)
                        }}</span>
                        <span class="truncate" title="Who owns it">{{ owner(agent) }}</span>
                      </span>
                    </a>
                    @if (row.talk) {
                      <!-- After the row's link, not in it: an icon on a narrow list, else a button. -->
                      <a
                        hlmBtn
                        variant="outline"
                        class="text-primary me-1.5 size-11 shrink-0 border-0 bg-transparent p-0 text-xl @2xl:text-foreground @2xl:me-3 @2xl:h-9 @2xl:w-auto @2xl:border @2xl:px-4 @2xl:text-sm"
                        data-testid="talk-to"
                        [routerLink]="['/c', companyId, 'conversations', 'new']"
                        [queryParams]="{ agentId: agent.id }"
                        [attr.aria-label]="'Talk to ' + agent.name"
                      >
                        <ng-icon name="lucideMessageSquarePlus" aria-hidden="true" />
                        <span class="hidden @2xl:inline">Talk to</span>
                      </a>
                    } @else {
                      <span class="hidden w-28.5 shrink-0 @2xl:block"></span>
                    }
                  </li>
                }
              </app-row-group>
            } @empty {
              <p class="text-muted-foreground px-4 py-6 text-center text-sm" data-testid="no-match">
                @if (agents.loadingMore()) {
                  Looking through all agents…
                } @else {
                  No agent matches “{{ q().trim() }}”.
                }
              </p>
            }
          </app-sheet>
          @if (agents.moreFailed()) {
            <app-error-state
              class="block max-md:p-4"
              [error]="agents.error()"
              heading="Couldn't load more"
              (retry)="agents.retry()"
            />
          } @else if (agents.hasMore() && !q().trim()) {
            <div class="flex justify-center p-4"><app-load-more [list]="agents" /></div>
          }
        }
      </app-place-page>
      <router-outlet />
    </app-list-and-page>
  `,
})
export class Agents {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly caller = inject(CallerPrincipal);
  protected readonly current = inject(CurrentCompany);

  protected readonly at = listAndPage('agentId');

  /** `?show=all` shows every agent the reader sees; otherwise those they may use. */
  readonly show = input<string | undefined>(undefined);

  protected readonly shownOptions = SHOWN;
  protected readonly shown = computed<AgentsShown>(() =>
    this.show() === 'all' ? 'all' : 'usable',
  );
  /** A member who may work: a Viewer starts and edits nothing (ADR-0077). */
  protected readonly member = computed(() => mayWork(this.current.access()));
  protected readonly viewer = computed(() => isViewer(this.current.access()));

  /** The search is open in a narrow list. */
  protected readonly finding = signal(false);
  /** What the reader typed: part of a name, a handle, what it does, or its owner. */
  protected readonly q = signal('');

  protected readonly agents = pagedResource<AgentSummary, { companyId: string; usable: boolean }>({
    params: () => {
      const companyId = this.current.id();
      return companyId ? { companyId, usable: this.shown() === 'usable' } : undefined;
    },
    load: ({ companyId, usable }, cursor) =>
      this.api.invoke(listAgents, { companyId, usable, limit: PAGE_SIZE, cursor }),
  });

  private readonly rows = computed<readonly AgentRow[]>(() => {
    const q = this.q().trim().toLowerCase();
    return this.agents
      .items()
      .filter(
        (a) =>
          !q ||
          [a.name, a.handle, a.description, a.ownerName].some((v) => v?.toLowerCase().includes(q)),
      )
      .map((agent) => this.rowOf(agent));
  });
  /** Those that wait for the reader, then the rest; one group without a heading when none waits. */
  protected readonly groups = computed(() => {
    const waits = this.rows().filter((row) => this.waits(row.agent));
    const rest = this.rows().filter((row) => !this.waits(row.agent));
    return [
      { id: 'needs', heading: 'Needs you', count: waits.length, rows: waits },
      {
        id: 'rest',
        heading: waits.length > 0 ? 'Everything else' : '',
        count: undefined,
        rows: rest,
      },
    ].filter((group) => group.rows.length > 0);
  });

  constructor() {
    // A page beside the list changed an agent: the list reads itself again.
    const changes = inject(ListChanges);
    let known = changes.count('agents');
    effect(() => {
      const now = changes.count('agents');
      if (now !== known) this.agents.refresh();
      known = now;
    });
    // The server has no search: what was typed is looked for in every agent.
    effect(() => {
      if (this.q().trim() && this.agents.hasMore() && !this.agents.moreFailed()) {
        this.agents.loadMore();
      }
    });
  }

  /** A new version waits for this reader, who may use the agent. */
  private waits(agent: AgentSummary): boolean {
    return agent.wideningPending && canUseAgent(agent) && this.member();
  }

  private rowOf(agent: AgentSummary): AgentRow {
    const note = [agent.description, agent.builtIn ? 'comes with Tinfirm' : '']
      .filter(Boolean)
      .join(' · ');
    const row = { agent, note, talk: canUseAgent(agent) && this.member() };
    if (this.waits(agent)) {
      return {
        ...row,
        state: { id: 'agent-widening', text: 'New version to accept', tone: 'human' },
      };
    }
    if (agent.status === 'PAUSED') {
      return {
        ...row,
        state: { id: 'agent-paused', text: 'Paused', tone: 'muted' },
        note: '· Its turns wait until it is resumed',
      };
    }
    if (!agent.usableByMe) {
      return {
        ...row,
        state: { id: 'agent-not-usable', text: 'Not shared with you', tone: 'muted' },
      };
    }
    if (canEditAgent(agent) && agent.skillUpdates > 0) {
      return {
        ...row,
        state: {
          id: 'agent-skill-updates',
          text: plural(agent.skillUpdates, 'skill update'),
          tone: 'agent',
        },
      };
    }
    return { ...row, state: null };
  }

  protected setShown(value: string): void {
    void this.router.navigate([], {
      queryParams: { show: value === 'all' ? 'all' : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected runtimes(agent: AgentSummary): string {
    return runtimesText(agent.runtimes);
  }

  protected owner(agent: AgentSummary): string {
    if (agent.builtIn) return 'Tinfirm';
    const me = this.caller.id();
    return me && me === agent.ownerPrincipalId ? 'You' : (agent.ownerName ?? 'The admins');
  }
}
