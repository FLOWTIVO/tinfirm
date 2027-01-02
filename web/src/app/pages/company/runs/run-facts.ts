import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Conversation, Run } from '../../../api/generated/models';
import { RUNNER_HOST_SCOPE_LABELS, RUNTIME_LABELS } from '../../../shared/labels';
import { Fact } from '../../../shared/place/rows';
import {
  contextPercent,
  formatUsage,
  isRunActive,
  resumeText,
  runCostText,
  runDuration,
  turnReasonPhrase,
  usageTitle,
} from '../../../shared/run-status';
import { placementText } from '../../../shared/runner-hosts/isolation-view';
import { Time } from '../../../shared/time';
import { fromRun } from '../../../shared/who-acts-who-pays-view';
import { RunRepositories } from './run-repositories';
import { RunStream } from './run-stream';

/**
 * What is known of a run besides its steps (ADR-0146): for whom it runs and who pays, where, with
 * which session, what it cost, and its repositories. At the side from `lg`, else a tab.
 */
@Component({
  selector: 'app-run-facts',
  imports: [Fact, RouterLink, RunRepositories, Time],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-5 p-4', 'data-testid': 'run-facts' },
  template: `
    @let r = run();
    <section class="flex flex-col gap-1">
      <h2
        class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] font-semibold max-lg:sr-only"
      >
        Details
      </h2>
      <dl class="[&_dt]:w-21">
        <div app-fact name="For" data-testid="run-person">{{ who().person }}</div>
        <div app-fact name="Paid from" data-testid="run-payer">{{ who().payer }}</div>
        @if (conversation(); as c) {
          <div app-fact name="Agent">
            <a [class]="link" [routerLink]="['/c', companyId(), 'agents', r.agentId]">{{
              c.agentName
            }}</a>
          </div>
        }
        <div app-fact name="Turn" data-testid="run-turn">
          {{ r.turnNumber }} of
          <a
            data-testid="run-conversation"
            [class]="link"
            [routerLink]="['/c', companyId(), 'conversations', r.conversationId]"
            ><span class="font-mono text-[0.8125rem]">{{ r.conversationKey }}</span></a
          >{{ reason() ? ', ' + reason() : '' }}
        </div>
        @if (r.startedAt; as at) {
          <div app-fact name="Started">
            <app-time mode="clock" [value]="at" />{{ waited() ? ', waited ' + waited() : '' }}
          </div>
        } @else {
          <div app-fact name="Queued"><app-time mode="clock" [value]="r.createdAt" /></div>
        }
        @if (took(); as duration) {
          <div app-fact name="Took">{{ duration }}</div>
        }
        <div app-fact name="Runs on" data-testid="run-host">
          @if (r.runnerHostName; as host) {
            {{ host }}{{ r.runnerHostKind ? ', ' + hostKinds[r.runnerHostKind] : '' }}
          } @else {
            No runner host yet
          }
        </div>
        @if (placement(); as p) {
          <div app-fact name="Isolation" data-testid="run-placement">{{ p }}</div>
        }
        <div app-fact name="Runtime">{{ runtime() }}</div>
        @if (session(); as s) {
          <div app-fact name="Session" data-testid="run-session">{{ s }}</div>
        }
        @if (r.branch) {
          <div app-fact name="Branch">
            <code class="font-mono text-[0.8125rem]">{{ r.branch }}</code>
          </div>
        }
        @if (cost(); as c) {
          <div app-fact name="Cost" data-testid="run-cost">
            <span class="tabular-nums" [title]="c.title">{{ c.text }}</span>
            @if (c.estimate) {
              <span class="text-muted-foreground block text-[0.8125rem] leading-[1.125rem]">{{
                c.title
              }}</span>
            }
          </div>
        }
        @if (usage(); as u) {
          <div app-fact name="Tokens" data-testid="run-tokens">
            <span class="tabular-nums" [title]="u.title">{{ u.text }}</span>
          </div>
          @if (u.context !== null) {
            <div app-fact name="Context" data-testid="run-context">
              {{ u.context }}% used
              <span
                class="bg-secondary relative mt-1.5 block h-1.5 overflow-hidden rounded-full"
                role="meter"
                aria-label="Context window used"
                aria-valuemin="0"
                aria-valuemax="100"
                [attr.aria-valuenow]="u.context"
              >
                <span
                  class="absolute inset-y-0 start-0 rounded-full"
                  [class]="u.context >= 85 ? 'bg-warning' : 'bg-primary'"
                  [style.width.%]="u.context"
                ></span>
              </span>
            </div>
          }
        }
      </dl>
      <p class="text-muted-foreground pt-1 text-[0.8125rem] leading-[1.125rem] text-pretty">
        It acts with the accounts its conversation bound to each system.
      </p>
    </section>
    @if (r.repositories.length > 0) {
      <section class="flex flex-col gap-2">
        <h2 class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] font-semibold">
          Repositories
        </h2>
        <app-run-repositories
          [repositories]="r.repositories"
          [active]="active()"
          [links]="links()"
        />
      </section>
    }
  `,
})
export class RunFacts {
  private readonly stream = inject(RunStream);

  readonly run = input.required<Run>();
  readonly companyId = input.required<string>();
  /** Its conversation, once read: the agent's name, and where its repositories are. */
  readonly conversation = input<Conversation | null>(null);
  readonly principalId = input<string | null>(null);

  protected readonly link =
    'hover:decoration-primary focus-visible:ring-ring/50 rounded-sm underline decoration-1 underline-offset-2 outline-none focus-visible:ring-3';
  protected readonly hostKinds = RUNNER_HOST_SCOPE_LABELS;

  protected readonly active = computed(() => isRunActive(this.run().status));
  protected readonly who = computed(() => {
    const run = this.run();
    const mine = !!this.principalId() && run.personPrincipalId === this.principalId();
    return {
      person: mine ? 'You' : (run.personName ?? 'Its person'),
      payer: fromRun(run, { principalId: this.principalId() }).pays.text,
    };
  });
  protected readonly reason = computed(() => turnReasonPhrase(this.run().turnReason));
  protected readonly runtime = computed(() => RUNTIME_LABELS[this.run().runtime]);
  protected readonly waited = computed(() =>
    runDuration(this.run().createdAt, this.run().startedAt),
  );
  protected readonly took = computed(() => {
    const { startedAt, finishedAt } = this.run();
    return finishedAt ? runDuration(startedAt, finishedAt) : null;
  });
  /** The level its host was placed at, and why it ran there (ADR-0113). */
  protected readonly placement = computed(() =>
    placementText(this.run().isolationLevel, this.run().placementNote),
  );
  protected readonly session = computed(() => resumeText(this.run()));
  /**
   * What it cost (`Run.cost`, ADR-0121): settled, or the server's estimate, said as one; never the
   * runtime's own figure.
   */
  protected readonly cost = computed(() => runCostText(this.run().cost));

  /**
   * The tokens its runtime reported so far, and the share of the model's context window its prompt
   * used (of the window the gateway names, `Run.contextWindow`, never the runtime's own).
   */
  protected readonly usage = computed(() => {
    const live = this.stream.summary().usage;
    const usage = live ?? this.run().usage;
    if (!usage) return null;
    return {
      text: formatUsage(usage),
      title: usageTitle(usage),
      context: contextPercent(live?.contextUsed, this.run().contextWindow),
    };
  });

  protected readonly links = computed(() =>
    Object.fromEntries(
      (this.conversation()?.workspace ?? []).flatMap((w) =>
        w.repositoryId && w.url ? [[w.repositoryId, w.url]] : [],
      ),
    ),
  );
}
