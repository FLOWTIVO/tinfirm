import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  resource,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import {
  lucideCoins,
  lucideEye,
  lucideFolderGit2,
  lucideHistory,
  lucideUserRoundKey,
} from '@ng-icons/lucide';
import { Api } from '../../../api/generated/api';
import { listConversationReads } from '../../../api/generated/functions';
import type {
  Conversation,
  ConversationRepository,
  ModelAccessView,
} from '../../../api/generated/models';
import {
  ConversationReads,
  OWNER_READS_TEXT,
  readsSummary,
} from '../../../shared/conversation-reads';
import {
  formatCost,
  formatTokens,
  RUN_STATUS_LABELS,
  RunStatusBadge,
} from '../../../shared/run-status';
import { Time } from '../../../shared/time';
import { UnfoldRow } from '../../../shared/unfold-row';
import { WhoActsWhoPays } from '../../../shared/who-acts-who-pays';
import { conversationShort } from '../../../shared/who-acts-who-pays-view';
import { capitalised, plural } from '../../../shared/words';
import { ConversationFiles } from './conversation-files';
import { ConversationMeta } from './conversation-meta';
import { ConversationOutputs } from './conversation-outputs';
import {
  conversationCost,
  type CostSummary,
  tokenBreakdown,
  tokenTotal,
} from './conversation-view';

/** A part of the conversation page below `lg`, where one shows at a time. */
export type ConversationTab = 'thread' | 'files' | 'details';

/** Why a repository of the workspace is read-only (plan §4.1: "the grant of Analysts is read-only"). */
export function readOnlyWhy(
  repo: ConversationRepository,
  c: Pick<Conversation, 'bindings'>,
): string {
  switch (repo.readOnlyCause) {
    case 'GRANT': {
      const binding = repo.systemId ? c.bindings.find((b) => b.systemId === repo.systemId) : null;
      return binding?.groupName
        ? `the grant of ${binding.groupName} is read-only`
        : 'the grant it acts through is read-only';
    }
    case 'REQUEST':
      return 'the approval gave it read access';
    case 'AGENT':
      return 'the agent reads it only';
    case 'SHADOW':
      return 'shadow mode: nothing is pushed';
    default:
      return 'read-only';
  }
}

/** "$1.24", "$0.00" for nothing. */
function usd(value: number): string {
  return value > 0 ? (formatCost(value) ?? '$0.00') : '$0.00';
}

/** "$1.24", "~$1.35" while turns are not settled yet, "$0.00" before any spend. */
export function costTotal(cost: CostSummary): string {
  return cost.pendingTurns > 0 ? `~${usd(cost.total)}` : usd(cost.total);
}

/** What the total holds, in words: settled and estimated turns, and a subscription's tokens. */
export function costNotes(cost: CostSummary): string[] {
  const notes: string[] = [];
  if (cost.pendingTurns > 0) {
    const turns = plural(cost.pendingTurns, 'turn');
    const settled = cost.settledTurns > 0 ? `${usd(cost.settled)} settled, and ` : '';
    const note =
      cost.estimated > 0
        ? `${settled}~${usd(cost.estimated)} estimated for ${turns} whose spend settles a few ` +
          `minutes after it ends: the relay’s tokens at the gateway’s prices.`
        : `${settled}${turns} still to settle, a few minutes after it ends: no estimate of its ` +
          `cost yet.`;
    notes.push(capitalised(note));
  } else if (cost.settledTurns > 0) {
    notes.push(`The settled spend of ${plural(cost.settledTurns, 'turn')}.`);
  }
  if (cost.subscriptionTokens > 0) {
    notes.push(`${formatTokens(cost.subscriptionTokens)} tokens on a subscription, at no cost.`);
  }
  if (notes.length === 0) {
    notes.push('No spend recorded yet: a turn’s spend settles a few minutes after it ends.');
  }
  return notes;
}

/**
 * What belongs to a conversation beside its thread (plan §4.1, `ConversationSide`; ADR-0145), in
 * two parts: its files (what the agent made, what its person added) and its details. From `lg`
 * they are one column beside the thread; below it each is a tab of the page (`tab`), and the one
 * not shown keeps its scroll place.
 *
 * The details start with what the conversation is (`ConversationMeta`), then one row per subject,
 * which unfolds in place: who acts and who pays (open from the start), for its person who can read
 * it and who did (the standing Owner notice: security review, row 18), the repositories and the
 * network hosts its next turn may reach, what it cost so far (settled spend and tokens, and the
 * server's estimate and the reported tokens of turns not settled yet, marked as one), and the
 * turns (each a link to its run). A file added or deleted is told to the page (`changed`), which
 * reads the conversation again, and a refused one (`refused`), which shows the files; `pickFile()`
 * opens the file picker for the composer's attach button.
 */
@Component({
  selector: 'app-conversation-side',
  imports: [
    RouterLink,
    ConversationFiles,
    ConversationMeta,
    ConversationOutputs,
    ConversationReads,
    RunStatusBadge,
    Time,
    UnfoldRow,
    WhoActsWhoPays,
  ],
  providers: [
    provideIcons({
      lucideCoins,
      lucideEye,
      lucideFolderGit2,
      lucideHistory,
      lucideUserRoundKey,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'max-lg:contents lg:relative lg:block lg:min-h-0 lg:min-w-0 lg:overflow-y-auto lg:overscroll-contain lg:border-s lg:[grid-area:side]',
    'data-testid': 'conversation-side',
  },
  template: `
    @let c = conversation();
    <div
      id="conversation-files-panel"
      [class]="panel"
      [class.max-lg:invisible]="tab() !== 'files'"
      [attr.role]="tab() ? 'tabpanel' : null"
      [attr.aria-labelledby]="tab() ? 'conversation-tab-files' : null"
    >
      <app-conversation-outputs
        [companyId]="companyId()"
        [conversationId]="c.id"
        [outputs]="c.outputs"
        [attachments]="c.attachments"
        [turns]="c.turns"
      />
      <app-conversation-files
        [companyId]="companyId()"
        [conversationId]="c.id"
        [attachments]="c.attachments"
        [mine]="mine()"
        [personName]="c.personName ?? null"
        [ended]="c.state === 'ENDED'"
        [mayAcknowledge]="mayAcknowledge()"
        (added)="changed.emit()"
        (deleted)="changed.emit()"
        (refused)="refused.emit()"
      />
    </div>

    <div
      id="conversation-details-panel"
      class="lg:border-t"
      data-testid="conversation-details"
      [class]="panel"
      [class.max-lg:invisible]="tab() !== 'details'"
      [attr.role]="tab() ? 'tabpanel' : null"
      [attr.aria-labelledby]="tab() ? 'conversation-tab-details' : null"
    >
      <app-conversation-meta
        class="px-4 py-3.5"
        [conversation]="c"
        [companyId]="companyId()"
        [mine]="mine()"
      />
      <app-unfold-row
        icon="lucideUserRoundKey"
        heading="Who acts and who pays"
        [summary]="acts()"
        [unfolded]="true"
      >
        <app-who-acts-who-pays
          heading=""
          [conversation]="c"
          [access]="access()"
          [principalId]="principalId()"
          [framed]="false"
        />
      </app-unfold-row>
      @if (mine()) {
        <!-- The standing Owner notice, and who read it besides its person (package 6, W7). -->
        <app-unfold-row
          icon="lucideEye"
          heading="Who can read this"
          data-testid="owner-notice"
          [summary]="readBy()"
        >
          <app-conversation-reads
            [companyId]="companyId()"
            [conversationId]="c.id"
            [readers]="readers()"
            [intro]="ownerReads"
          />
        </app-unfold-row>
      }
      <app-unfold-row
        icon="lucideFolderGit2"
        heading="Repositories and network"
        data-testid="side-workspace"
        [summary]="reaches()"
      >
        @if (c.workspace.length > 0) {
          <ul class="flex flex-col gap-1.5 text-[0.8125rem]">
            @for (repo of c.workspace; track repo.repositoryId) {
              <li
                class="flex min-w-0 flex-wrap items-baseline gap-x-1.5"
                [attr.data-repository]="repo.repositoryId"
              >
                @if (repo.url) {
                  <a
                    class="text-foreground hover:decoration-primary focus-visible:ring-ring/50 max-w-full truncate rounded-sm py-1 font-mono text-xs underline decoration-1 underline-offset-2 outline-none focus-visible:ring-3"
                    target="_blank"
                    rel="noopener noreferrer"
                    [href]="repo.url"
                    >{{ repo.name }}<span class="sr-only"> (opens in a new tab)</span></a
                  >
                } @else {
                  <span class="max-w-full truncate font-mono text-xs">{{ repo.name }}</span>
                }
                <span class="text-muted-foreground" aria-hidden="true">·</span>
                <span class="text-muted-foreground" data-testid="repository-access">
                  @if (repo.readOnly) {
                    Read-only: {{ why(repo) }}
                  } @else {
                    Read and write
                  }
                  @if (repo.source === 'REQUESTED') {
                    · added on request
                  }
                </span>
              </li>
            }
          </ul>
        } @else {
          <p class="text-muted-foreground text-[0.8125rem]">
            No repositories: the agent works without code.
          </p>
        }
        @if (hosts().length > 0) {
          <div class="flex flex-col gap-1.5" data-testid="side-hosts">
            <h3 class="text-muted-foreground text-xs font-semibold">Network hosts</h3>
            <ul class="flex flex-wrap gap-1.5">
              @for (host of hosts(); track host.name) {
                <li
                  class="bg-secondary inline-flex h-6 max-w-full items-center rounded-full px-2.5 font-mono text-xs"
                  [title]="host.granted ? 'Granted in this conversation' : 'The agent’s'"
                >
                  <span class="truncate">{{ host.name }}</span>
                </li>
              }
            </ul>
            @if (c.grantedHosts.length > 0) {
              <p class="text-muted-foreground text-xs">
                {{ c.grantedHosts.join(', ') }} granted in this conversation.
              </p>
            }
          </div>
        }
      </app-unfold-row>
      @if (cost(); as spent) {
        <app-unfold-row
          icon="lucideCoins"
          heading="Cost"
          data-testid="side-cost"
          [summary]="total(spent) + ' so far'"
        >
          @if (tokens(spent); as breakdown) {
            <p
              class="text-muted-foreground font-mono text-xs tabular-nums"
              data-testid="cost-tokens"
              [title]="'Tokens: ' + breakdown"
            >
              <span class="sr-only">Tokens: </span>{{ breakdown }}
            </p>
          }
          @for (note of notes(spent); track $index) {
            <p class="text-muted-foreground text-xs" data-testid="cost-note">{{ note }}</p>
          }
        </app-unfold-row>
      }
      @if (c.turns.length > 0) {
        <app-unfold-row
          icon="lucideHistory"
          heading="Turns"
          data-testid="side-turns"
          [summary]="turnsShort()"
        >
          <ol class="flex flex-col gap-1.5 text-[0.8125rem]">
            @for (run of turns(); track run.id) {
              <li class="flex min-w-0 items-center gap-2">
                <a
                  class="hover:decoration-primary focus-visible:ring-ring/50 min-w-0 flex-1 truncate rounded-sm underline decoration-1 underline-offset-2 outline-none focus-visible:ring-3 max-lg:py-2.5"
                  [routerLink]="[
                    '/c',
                    companyId(),
                    'conversations',
                    conversation().id,
                    'runs',
                    run.id,
                  ]"
                  >Turn {{ run.turnNumber }}<span class="sr-only">, view its run</span></a
                >
                <app-time
                  class="text-muted-foreground shrink-0 font-mono text-xs"
                  mode="clock"
                  [value]="run.createdAt"
                />
                <app-run-status-badge class="shrink-0" [status]="run.status" />
              </li>
            }
          </ol>
        </app-unfold-row>
      }
    </div>
  `,
})
export class ConversationSide {
  readonly conversation = input.required<Conversation>();
  readonly companyId = input.required<string>();
  /** The reader is the conversation's person: they add and delete its files. */
  readonly mine = input(false);
  /** OWNER or ADMIN: may store a file that looks like a credential, once acknowledged (ADR-0014). */
  readonly mayAcknowledge = input(false);
  /** The reader's principal and model access: whose accounts act, what is left of the budget. */
  readonly principalId = input<string | null>(null);
  readonly access = input<ModelAccessView | null>(null);
  /** Below `lg`, the page's tab that shows now; null from `lg`, where both parts show. */
  readonly tab = input<ConversationTab | null>(null);
  /** A file was added or deleted: the page reads the conversation again. */
  readonly changed = output<void>();
  /** A file was refused: the files say why. */
  readonly refused = output<void>();

  private readonly api = inject(Api);
  private readonly files = viewChild(ConversationFiles);

  /** A tab of the page below `lg`: in the thread's place, scrolled on its own. */
  protected readonly panel =
    'bg-card relative min-w-0 max-lg:min-h-0 max-lg:overflow-y-auto max-lg:overscroll-contain max-lg:[grid-area:body]';
  protected readonly ownerReads = OWNER_READS_TEXT;

  protected readonly acts = computed(() =>
    conversationShort(this.conversation(), { principalId: this.principalId() }, this.access()),
  );
  private readonly reads = resource({
    params: () =>
      this.mine()
        ? { companyId: this.companyId(), conversationId: this.conversation().id }
        : undefined,
    loader: ({ params }) => this.api.invoke(listConversationReads, params),
  });
  /** Who read it, once read; while it loads or failed, its own list reads it again and says so. */
  protected readonly readers = computed(() =>
    this.reads.hasValue() ? (this.reads.value() ?? []) : null,
  );
  protected readonly readBy = computed(() => {
    const readers = this.readers();
    return readers ? `The Owner can; ${readsSummary(readers)}` : 'The Owner can';
  });
  /** "2 repositories, 3 hosts". */
  protected readonly reaches = computed(() => {
    const repositories = this.conversation().workspace.length;
    const hosts = this.hosts().length;
    return [
      repositories ? plural(repositories, 'repository', 'repositories') : 'No repositories',
      hosts ? plural(hosts, 'host') : '',
    ]
      .filter(Boolean)
      .join(', ');
  });
  /** "3 turns, the last completed". */
  protected readonly turnsShort = computed(() => {
    const turns = this.turns();
    const status = RUN_STATUS_LABELS[turns[0].status].toLowerCase();
    return `${plural(turns.length, 'turn')}, ${turns.length > 1 ? 'the last ' : ''}${status}`;
  });

  /** What it cost so far, once it has turns; null while the server sends no cost. */
  protected readonly cost = computed(() => {
    const c = this.conversation();
    return c.turns.length > 0 ? conversationCost(c) : null;
  });
  protected readonly total = costTotal;
  protected readonly notes = costNotes;

  /** "In 1,150 · Cache write 210 · Cache read 5,400 · Out 325"; nothing before any token. */
  protected tokens(cost: CostSummary): string | null {
    return tokenTotal(cost.tokens) > 0 ? tokenBreakdown(cost.tokens) : null;
  }

  /** The hosts its next turn may reach (`hosts`), the agent's and the granted ones. */
  protected readonly hosts = computed(() => {
    const c = this.conversation();
    const granted = new Set(c.grantedHosts);
    const all = c.hosts ?? [...c.grantedHosts];
    return all.map((name) => ({ name, granted: granted.has(name) }));
  });
  /** The newest turn first. */
  protected readonly turns = computed(() =>
    [...this.conversation().turns].sort((a, b) => b.turnNumber - a.turnNumber),
  );

  /** Opens the file picker of its files, when the reader may add one. */
  pickFile(): boolean {
    return this.files()?.pick() ?? false;
  }

  protected why(repo: ConversationRepository): string {
    return readOnlyWhy(repo, this.conversation());
  }
}
