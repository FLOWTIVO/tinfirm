import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import {
  lucideBot,
  lucideGitPullRequest,
  lucideKeyRound,
  lucideMessagesSquare,
  lucideUsers,
  lucideUsersRound,
  lucideZap,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { closeDeparture, getDeparture, setAgentOwner } from '../../../api/generated/functions';
import type { Departure, DepartureAgent } from '../../../api/generated/models';
import { hasProblemCode, problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { mediaQuery, THREE_COLUMNS } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { DEPARTURE_CREDENTIAL_FIXES } from '../../../shared/governance-labels';
import { formatDay } from '../../../shared/labels';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { THING } from '../../../shared/place/thing-page';
import { Time } from '../../../shared/time';
import { UnfoldRow } from '../../../shared/unfold-row';
import { plural } from '../../../shared/words';
import { PeoplePicker } from '../groups/people-picker';
import { needsPhrase, openItems } from './departure-view';
import { MembersData } from './members-data';
import { firstName } from './members-view';

/** What a member leaves, as the page orders it: what needs someone first. */
const PARTS = ['triggers', 'connectedCredentials', 'emptyGroups', 'agents'] as const;

/**
 * People › Left › one person (ADR-0146): what they left behind (the package 6 contract, §5.5;
 * CONVENTIONS §15.13), computed by the server from the state. Their triggers paused until someone
 * takes them, the systems' credentials they connected (ADR-0072) and the groups left without a
 * member need someone, and keep the list open; then the agents passed to the admins, which get a
 * new owner here (`PUT /agents/{id}/owner`), the change requests their conversations opened, and
 * their ended conversations. Closing the list early asks first.
 */
@Component({
  selector: 'app-departure-page',
  imports: [
    ErrorAlert,
    ErrorState,
    HlmButton,
    HlmSpinner,
    ListSkeleton,
    Notice,
    PANEL,
    PeoplePicker,
    ROWS,
    RouterLink,
    THING,
    Time,
    UnfoldRow,
  ],
  providers: [
    provideIcons({
      lucideBot,
      lucideGitPullRequest,
      lucideKeyRound,
      lucideMessagesSquare,
      lucideUsers,
      lucideUsersRound,
      lucideZap,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      backLabel="who left"
      [heading]="(loaded()?.name ?? 'Someone') + ' left'"
      [back]="['/c', current.id(), 'left']"
      [beside]="beside()"
    >
      @if (loaded(); as d) {
        <app-tile thingLead off [person]="d.name" />
      }
      @if (loaded(); as d) {
        <span thingState class="truncate" data-testid="departure-state"
          >{{ day() && day() + ' · ' }}{{ d.closedAt ? 'the list is closed' : needs() }}</span
        >
      }
      @if (loaded(); as d) {
        <div class="max-w-2xl md:p-5">
          @if (d.closedAt) {
            <app-notice
              class="max-md:m-4 md:mb-4"
              tone="good"
              heading="The list is closed"
              data-testid="departure-closed"
            >
              Closed <app-time [value]="d.closedAt" />.
            </app-notice>
          }
          <app-sheet class="-mt-px md:mt-0 md:[&>:first-child]:border-t-0">
            <app-unfold-row
              bare
              icon="lucideZap"
              heading="Triggers"
              data-testid="departure-triggers"
              [summary]="d.triggers.length ? ', take over or delete' : 'None paused'"
              [unfolded]="unfolds('triggers')"
            >
              @if (d.triggers.length; as count) {
                <app-state unfoldState tone="human">{{ count }} paused</app-state>
              }
              <ul class="divide-y">
                @for (trigger of d.triggers; track trigger.id) {
                  <li>
                    <a
                      app-setting
                      [name]="trigger.name"
                      [value]="waiting(trigger.waitingConversations)"
                      [routerLink]="['/c', current.id(), 'triggers', trigger.id]"
                    >
                      <app-tile settingLead icon="lucideZap" />
                    </a>
                  </li>
                } @empty {
                  <li class="text-muted-foreground px-4 py-3">They wrote none that still waits.</li>
                }
              </ul>
            </app-unfold-row>
            <app-unfold-row
              bare
              icon="lucideKeyRound"
              heading="System credentials"
              data-testid="departure-accounts"
              [summary]="
                d.connectedCredentials.length
                  ? ', give ' + (d.connectedCredentials.length === 1 ? 'it' : 'each') + ' a new one'
                  : 'None are theirs'
              "
              [unfolded]="unfolds('connectedCredentials')"
            >
              @if (d.connectedCredentials.length; as count) {
                <app-state unfoldState tone="human">{{ count }} may be theirs</app-state>
              }
              <ul class="divide-y">
                @for (credential of d.connectedCredentials; track credential.credentialId) {
                  <li data-testid="departure-credential">
                    <a
                      app-setting
                      wrap
                      [name]="credential.systemName + ', ' + credential.credentialName"
                      [value]="fixes[credential.kind]"
                      [routerLink]="['/c', current.id(), 'systems', credential.systemId]"
                      [fragment]="'credential-' + credential.credentialId"
                    >
                      <app-tile settingLead icon="lucideKeyRound" />
                    </a>
                  </li>
                } @empty {
                  <li class="text-muted-foreground px-4 py-3">They connected none.</li>
                }
              </ul>
            </app-unfold-row>
            <app-unfold-row
              bare
              icon="lucideUsers"
              heading="Groups"
              data-testid="departure-groups"
              [summary]="
                d.emptyGroups.length ? ', nobody decides their approvals' : 'None left empty'
              "
              [unfolded]="unfolds('emptyGroups')"
            >
              @if (d.emptyGroups.length; as count) {
                <app-state unfoldState tone="human">{{ count }} left empty</app-state>
              }
              <ul class="divide-y">
                @for (group of d.emptyGroups; track group.id) {
                  <li>
                    <a
                      app-setting
                      [name]="group.name"
                      value="Add people, or give its triggers another team"
                      [routerLink]="['/c', current.id(), 'groups', group.id]"
                    >
                      <app-tile settingLead icon="lucideUsersRound" />
                    </a>
                  </li>
                } @empty {
                  <li class="text-muted-foreground px-4 py-3">
                    Every group they were in still has people.
                  </li>
                }
              </ul>
            </app-unfold-row>
            <app-unfold-row
              bare
              icon="lucideBot"
              heading="Agents"
              data-testid="departure-agents"
              [summary]="agentsText(d.agents.length)"
              [unfolded]="unfolds('agents')"
            >
              <ul class="divide-y">
                @for (agent of d.agents; track agent.id) {
                  <li class="flex items-center pe-4" [attr.data-agent]="agent.name">
                    <a
                      app-setting
                      class="min-w-0 flex-1"
                      value="With the admins now"
                      [name]="agent.name"
                      [opens]="false"
                      [routerLink]="['/c', current.id(), 'agents', agent.id]"
                    >
                      <app-tile settingLead [agent]="agent.name" />
                    </a>
                    <button
                      hlmBtn
                      variant="outline"
                      type="button"
                      aria-haspopup="dialog"
                      (click)="give(agent)"
                    >
                      Give<span class="sr-only"> {{ agent.name }} a new owner</span>
                    </button>
                  </li>
                } @empty {
                  <li class="text-muted-foreground px-4 py-3">No agent of theirs is ownerless.</li>
                }
              </ul>
            </app-unfold-row>
            <app-unfold-row
              bare
              icon="lucideGitPullRequest"
              heading="Change requests"
              data-testid="departure-changes"
              [summary]="
                d.changeRequests.length
                  ? d.changeRequests.length + ' open under their name'
                  : 'None open'
              "
            >
              <ul class="divide-y">
                @for (change of d.changeRequests; track change.url) {
                  <li>
                    <a
                      app-setting
                      target="_blank"
                      rel="noopener noreferrer"
                      [name]="shortUrl(change.url)"
                      [value]="
                        (change.state === 'DRAFT' ? 'Draft' : 'Open') +
                        ', someone may take it over there'
                      "
                      [href]="change.url"
                    >
                      <app-tile settingLead icon="lucideGitPullRequest" />
                    </a>
                  </li>
                } @empty {
                  <li class="text-muted-foreground px-4 py-3">
                    Their conversations left none open at a code host.
                  </li>
                }
              </ul>
            </app-unfold-row>
            <a
              app-setting
              class="border-t"
              icon="lucideMessagesSquare"
              name="Conversations"
              data-testid="departure-conversations"
              [value]="conversations(d.endedConversations)"
              [routerLink]="['/c', current.id(), 'settings', 'retention']"
              [queryParams]="{ erase: d.principalId, name: d.name }"
            ></a>
          </app-sheet>
          <app-error-alert class="block max-md:p-4 md:mt-4" [message]="closeError()" />
        </div>
      } @else if (departure.error()) {
        <app-error-state
          class="block p-4"
          [error]="departure.error()"
          heading="Couldn’t load what they left"
          [messages]="{ 'status:404': 'No member who left has this list.' }"
          (retry)="departure.reload()"
        />
      } @else {
        <app-list-skeleton class="block md:p-5" [rows]="5" />
      }
      @if (loaded() && !loaded()!.closedAt) {
        <div thingFoot class="contents">
          <button
            hlmBtn
            type="button"
            class="max-md:h-11.5 max-md:flex-1"
            data-testid="close-departure"
            [variant]="open() ? 'outline' : 'default'"
            [disabled]="closing()"
            (click)="open() ? asking.set(true) : close(false)"
          >
            @if (closing() && !asking()) {
              <hlm-spinner aria-hidden="true" />
            }
            Close the list
          </button>
        </div>
      }
    </app-thing-page>

    <app-panel
      width="narrow"
      testId="force-panel"
      [heading]="'Close it with ' + things() + ' open?'"
      [open]="asking()"
      (closed)="asking.set(false)"
    >
      <p class="text-[0.9375rem] leading-[1.375rem] text-pretty">
        Everything stays as it is: paused triggers stay paused. The admins are not asked again, and
        the audit log records that you accepted it.
      </p>
      <app-error-alert class="mt-3 block" [message]="closeError()" />
      <div panelFoot class="contents">
        <button
          hlmBtn
          variant="outline"
          type="button"
          class="max-md:hidden"
          (click)="asking.set(false)"
        >
          Keep it open
        </button>
        <button
          hlmBtn
          variant="destructive"
          type="button"
          class="max-md:flex-1"
          data-testid="confirm-force"
          [disabled]="closing()"
          (click)="close(true)"
        >
          @if (closing()) {
            <hlm-spinner aria-hidden="true" />
          }
          Close the list
        </button>
      </div>
    </app-panel>

    <app-panel
      testId="give-panel"
      [heading]="'Give ' + (agent()?.name ?? '') + ' to'"
      [open]="giving()"
      (closed)="giving.set(false)"
    >
      <app-people-picker single working label="New owner" [active]="giving()" [(picked)]="picked" />
      <p class="text-muted-foreground mt-3 text-[0.8125rem] leading-[1.1875rem]">
        They edit it as its author did. The admins still can.
      </p>
      <app-error-alert class="mt-3 block" [message]="giveError()" />
      <div panelFoot class="contents">
        <button
          hlmBtn
          type="button"
          class="max-md:flex-1"
          data-testid="confirm-give"
          [disabled]="picked().length === 0 || giveBusy()"
          (click)="giveAway()"
        >
          @if (giveBusy()) {
            <hlm-spinner aria-hidden="true" />
          }
          {{ owner() ? 'Give to ' + short(owner()!.displayName) : 'Pick someone' }}
        </button>
      </div>
    </app-panel>
  `,
})
export class DeparturePage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);
  private readonly data = inject(MembersData);
  protected readonly current = inject(CurrentCompany);

  /** From the route. */
  readonly principalId = input.required<string>();

  protected readonly beside = mediaQuery(THREE_COLUMNS);
  protected readonly fixes = DEPARTURE_CREDENTIAL_FIXES;
  protected readonly short = firstName;

  protected readonly departure = resource({
    params: () => {
      const companyId = this.current.id();
      return companyId ? { companyId, principalId: this.principalId() } : undefined;
    },
    loader: ({ params }) => this.api.invoke(getDeparture, params),
  });
  protected readonly loaded = computed<Departure | null>(() =>
    this.departure.hasValue() ? (this.departure.value() ?? null) : null,
  );
  protected readonly open = computed(() => {
    const d = this.loaded();
    return d ? openItems(d) : 0;
  });
  protected readonly needs = computed(() => needsPhrase(this.open()));
  protected readonly things = computed(() => plural(this.open(), 'thing'));
  protected readonly day = computed(() => formatDay(this.loaded()?.leftAt));

  /** The first with something in it is unfolded from the start; where there is room, each such. */
  protected unfolds(part: (typeof PARTS)[number]): boolean {
    const d = this.loaded();
    if (!d?.[part].length) return false;
    return this.beside() || PARTS.find((p) => d[p].length > 0) === part;
  }

  constructor() {
    // The list says what this page knows of the one it shows.
    effect(() => {
      const d = this.loaded();
      if (d) this.data.waiting.put(d.principalId, openItems(d));
    });
  }

  protected waiting(count: number | undefined): string {
    return count
      ? `Paused · ${plural(count, 'conversation waits', 'conversations wait')}`
      : 'Paused';
  }

  protected agentsText(count: number): string {
    if (!count) return 'None without an owner';
    return count === 1
      ? '1 is with the admins, give it an owner'
      : `${count} are with the admins, give them an owner`;
  }

  protected conversations(count: number): string {
    return count ? `${count} ended, retention removes them` : 'None of theirs ended';
  }

  /** "acme/shop/pull/57": where a change request is, without the scheme and the host. */
  protected shortUrl(url: string): string {
    return url.replace(/^https?:\/\/[^/]+\//, '');
  }

  // --- Agents: a new owner -----------------------------------------------------------------------

  /** The agent being given away; kept while its panel closes. */
  protected readonly agent = signal<DepartureAgent | null>(null);
  protected readonly giving = signal(false);
  protected readonly picked = linkedSignal<unknown, readonly string[]>({
    source: () => [this.agent(), this.giving()],
    computation: () => [],
  });
  private readonly picker = viewChild(PeoplePicker);
  protected readonly owner = computed(() => this.picker()?.chosen()[0] ?? null);
  protected readonly giveBusy = signal(false);
  protected readonly giveError = linkedSignal<boolean, string | null>({
    source: this.giving,
    computation: () => null,
  });

  protected give(agent: DepartureAgent): void {
    this.agent.set(agent);
    this.giving.set(true);
  }

  protected async giveAway(): Promise<void> {
    const companyId = this.current.id();
    const agent = this.agent();
    const owner = this.owner();
    if (!companyId || !agent || !owner?.principalId || this.giveBusy()) return;
    this.giveBusy.set(true);
    try {
      await this.api.invoke(setAgentOwner, {
        companyId,
        agentId: agent.id,
        body: { principalId: owner.principalId },
      });
      this.giving.set(false);
      this.notify.success(`${owner.displayName} owns ${agent.name} now`);
      this.departure.reload();
    } catch (error) {
      this.giveError.set(
        problemMessage(error, {
          VALIDATION_FAILED: 'Only an active member of the company can own an agent.',
        }),
      );
    } finally {
      this.giveBusy.set(false);
    }
  }

  // --- Closing -----------------------------------------------------------------------------------

  protected readonly asking = signal(false);
  protected readonly closing = signal(false);
  protected readonly closeError = linkedSignal<boolean, string | null>({
    source: this.asking,
    computation: () => null,
  });

  protected async close(force: boolean): Promise<void> {
    const companyId = this.current.id();
    if (!companyId || this.closing()) return;
    this.closing.set(true);
    this.closeError.set(null);
    try {
      await this.api.invoke(closeDeparture, {
        companyId,
        principalId: this.principalId(),
        body: { force },
      });
      this.asking.set(false);
      this.notify.success('The list is closed');
      this.data.left.reload();
      await this.router.navigate(['/c', companyId, 'left']);
    } catch (error) {
      // Something came up since the page was read.
      if (hasProblemCode(error, 'DEPARTURE_OPEN')) {
        this.departure.reload();
        this.asking.set(true);
      } else {
        this.closeError.set(problemMessage(error));
      }
    } finally {
      this.closing.set(false);
    }
  }
}
