import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideFlaskConical,
  lucideHistory,
  lucideLibraryBig,
  lucideScrollText,
  lucideUser,
  lucideUserKey,
  lucideUsers,
} from '@ng-icons/lucide';
import { Api } from '../../../api/generated/api';
import {
  getAgentReadiness,
  listAgentTestCases,
  listMyAccounts,
} from '../../../api/generated/functions';
import type { Agent } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CallerPrincipal } from '../../../core/caller-principal';
import { CurrentCompany } from '../../../core/current-company';
import { canEditAgent, canUseAgent, mayWork } from '../../../core/permissions';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Fold } from '../../../shared/place/fold';
import { Setting } from '../../../shared/place/rows';
import type { Tone } from '../../../shared/place/state-text';
import { Time } from '../../../shared/time';
import { WhoActsWhoPays } from '../../../shared/who-acts-who-pays';
import { fromReadiness } from '../../../shared/who-acts-who-pays-view';
import { joinWords, plural } from '../../../shared/words';
import { runtimesChoiceText, sharedNames } from './agent-labels';
import { AgentSkills, skillsText } from './agent-skills';
import { testCasesText } from './agent-test-view';

/**
 * What the reader may want to know of an agent, a line each that unfolds: who acts and who pays
 * when they use it (`getAgentReadiness`), its instructions, its skills, its test cases, whom it is
 * shared with and its version. On a computer the instructions and the skills stand in the middle of
 * the page, so `aside` leaves them out.
 */
@Component({
  selector: 'app-agent-facts',
  imports: [RouterLink, NgIcon, AgentSkills, Fold, ListSkeleton, Setting, Time, WhoActsWhoPays],
  providers: [
    provideIcons({
      lucideFlaskConical,
      lucideHistory,
      lucideLibraryBig,
      lucideScrollText,
      lucideUser,
      lucideUserKey,
      lucideUsers,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block divide-y border-b' },
  template: `
    @let a = agent();
    @let link = ['/c', companyId(), 'agents', a.id];
    @if (usable()) {
      <app-fold
        name="When you use it"
        icon="lucideUserKey"
        data-testid="when-you-use-it"
        [open]="true"
        [value]="usesText()"
        [tone]="usesTone()"
      >
        @if (readiness.value(); as r) {
          <app-who-acts-who-pays
            heading=""
            [flat]="true"
            [framed]="false"
            [readiness]="r"
            [access]="caller.modelAccess()"
            [accounts]="accounts()"
          />
        } @else if (readiness.error()) {
          <p class="text-destructive text-sm" role="alert">{{ readinessError() }}</p>
        } @else {
          <app-list-skeleton [rows]="2" />
        }
      </app-fold>
    }
    @if (!aside()) {
      <a
        app-setting
        name="Instructions"
        icon="lucideScrollText"
        data-testid="instructions-row"
        queryParamsHandling="preserve"
        [value]="firstLine()"
        [routerLink]="[link, 'instructions'].flat()"
      ></a>
      <app-fold name="Skills" icon="lucideLibraryBig" [value]="skills()" data-testid="skills-row">
        <app-agent-skills [companyId]="companyId()" [agent]="a" />
      </app-fold>
    }
    @if (editable()) {
      <a
        app-setting
        name="Test cases"
        icon="lucideFlaskConical"
        data-testid="agent-tests"
        [value]="tests()"
        [routerLink]="[link, 'tests'].flat()"
      ></a>
    }
    <app-fold
      name="Shared with"
      icon="lucideUsers"
      data-testid="agent-sharing"
      [open]="aside()"
      [value]="sharing()"
    >
      <div class="flex flex-col gap-1.5 text-sm">
        @if (a.shares.length + a.memberShares.length > 0) {
          <ul class="flex flex-col gap-1.5">
            @for (g of a.shares; track g.id) {
              <li class="flex min-w-0 items-center gap-2" [attr.data-group]="g.id">
                <ng-icon
                  name="lucideUsers"
                  class="text-muted-foreground shrink-0"
                  aria-hidden="true"
                />
                <span class="sr-only">Group</span>
                <span class="truncate" [title]="g.name">{{ g.name }}</span>
              </li>
            }
            @for (m of a.memberShares; track m.principalId) {
              <li class="flex min-w-0 items-center gap-2" [attr.data-person]="m.principalId">
                <ng-icon
                  name="lucideUser"
                  class="text-muted-foreground shrink-0"
                  aria-hidden="true"
                />
                <span class="sr-only">Person</span>
                <span class="truncate" [title]="m.name">{{ m.name }}</span>
              </li>
            }
          </ul>
        }
        <p class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty">
          @if (a.builtIn) {
            It comes with Tinfirm: every member may use it, and nobody edits it.
          } @else {
            Its owner and the company’s admins may edit it.
          }
        </p>
      </div>
    </app-fold>
    <app-fold icon="lucideHistory" data-testid="agent-version" [name]="'Version ' + a.version">
      <ng-container foldValue
        >Saved <app-time mode="day" [value]="a.updatedAt" />{{ ownedBy() }}</ng-container
      >
      <div
        class="text-muted-foreground flex flex-col gap-1.5 text-[0.8125rem] leading-[1.125rem] text-pretty"
        data-testid="agent-meta"
      >
        @if (a.acceptedVersion && a.acceptedVersion !== a.version) {
          <p class="text-foreground">
            You use version {{ a.acceptedVersion }} until you accept it.
          </p>
        }
        <p>{{ runs() }}</p>
        <p>{{ mays() }}</p>
      </div>
    </app-fold>
  `,
})
export class AgentFacts {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);
  protected readonly caller = inject(CallerPrincipal);

  readonly companyId = input.required<string>();
  readonly agent = input.required<Agent>();
  readonly aside = input(false, { transform: booleanAttribute });

  private readonly member = computed(() => mayWork(this.current.access()));
  protected readonly usable = computed(() => canUseAgent(this.agent()) && this.member());
  protected readonly editable = computed(() => canEditAgent(this.agent()));

  /** Who acts and who pays for the reader, when they may use it (nothing is stored). */
  protected readonly readiness = resource({
    params: () => {
      const a = this.agent();
      return this.usable()
        ? { agentId: a.id, version: a.acceptedVersion, status: a.status }
        : undefined;
    },
    loader: ({ params }) =>
      this.api.invoke(getAgentReadiness, {
        companyId: this.companyId(),
        agentId: params.agentId,
      }),
  });
  protected readonly readinessError = computed(() =>
    problemMessage(this.readiness.error(), {
      AGENT_NOT_USABLE: 'This agent is not shared with you.',
    }),
  );
  /** The reader's accounts, to name the group a grant comes from. */
  private readonly accountsRes = resource({
    params: () => (this.usable() ? this.companyId() : undefined),
    loader: ({ params: companyId }) => this.api.invoke(listMyAccounts, { companyId }),
  });
  protected readonly accounts = computed(() =>
    this.accountsRes.hasValue() ? (this.accountsRes.value()?.items ?? []) : [],
  );
  private readonly uses = computed(() => {
    const readiness = this.readiness.hasValue() ? this.readiness.value() : undefined;
    return readiness
      ? fromReadiness(readiness, { access: this.caller.modelAccess(), accounts: this.accounts() })
      : null;
  });
  /** What the reader must do, or what stops them, before how it goes. */
  private readonly stops = computed(() => {
    const uses = this.uses();
    const lines = uses ? [...uses.acts, uses.pays, ...(uses.runs ? [uses.runs] : [])] : [];
    return (
      lines.find((line) => line.tone === 'you') ?? lines.find((line) => line.tone === 'blocked')
    );
  });
  protected readonly usesText = computed(() => {
    const uses = this.uses();
    if (!uses) return 'It acts as you, with your accounts';
    const stops = this.stops();
    if (stops) return stops.text;
    const pays = uses.pays.text.charAt(0).toLowerCase() + uses.pays.text.slice(1);
    return uses.acts.length > 0 ? `Your accounts, ${pays}` : uses.pays.text;
  });
  protected readonly usesTone = computed<Tone>(() => {
    const tone = this.stops()?.tone;
    return tone === 'you' ? 'human' : tone === 'blocked' ? 'warn' : 'muted';
  });

  protected readonly firstLine = computed(
    () =>
      this.agent()
        .instructions.split('\n')
        .map((line) => line.replace(/^[#>*\-\s]+/, '').trim())
        .find(Boolean) ?? 'None yet',
  );
  protected readonly skills = computed(() => skillsText(this.agent()));

  private readonly testsRes = resource({
    params: () => (this.editable() ? this.agent().id : undefined),
    loader: ({ params: agentId }) =>
      this.api.invoke(listAgentTestCases, { companyId: this.companyId(), agentId }),
  });
  protected readonly tests = computed(() =>
    this.testsRes.hasValue()
      ? testCasesText(this.testsRes.value()?.items ?? [])
      : 'Its earlier conversations, run again',
  );

  protected readonly sharing = computed(() => {
    const a = this.agent();
    if (a.builtIn) return 'Every member';
    const names = sharedNames(a);
    return names.length > 0
      ? joinWords(names)
      : this.owned()
        ? 'Nobody, it is private to you'
        : 'Nobody else';
  });
  private readonly owned = computed(
    () => !!this.caller.id() && this.caller.id() === this.agent().ownerPrincipalId,
  );
  protected readonly ownedBy = computed(() => {
    const a = this.agent();
    if (a.builtIn) return ', comes with Tinfirm';
    return `, owned by ${this.owned() ? 'you' : (a.ownerName ?? 'the company’s admins')}`;
  });
  protected readonly runs = computed(() => {
    const a = this.agent();
    const minutes = a.turnTimeLimitMinutes ?? a.defaultTurnTimeLimitMinutes;
    const runs = `Runs on ${runtimesChoiceText(a.runtimes)}`;
    return minutes ? `${runs}, at most ${plural(minutes, 'minute')} a turn.` : `${runs}.`;
  });
  protected readonly mays = computed(() => {
    const a = this.agent();
    const remember = a.memoryAllowed === false ? 'may not' : 'may';
    const notify = a.notificationsAllowed ? 'may' : 'may not';
    return remember === notify
      ? `It ${remember} remember${remember === 'may' ? ' and' : ' or'} notify people.`
      : `It ${remember} remember and ${notify} notify people.`;
  });
}
