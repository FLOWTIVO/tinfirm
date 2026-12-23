import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleCheck, lucideCircleX, lucideWandSparkles } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  createAgent,
  createSystem,
  createTrigger,
  discardDraft,
  getAgent,
  getTrigger,
  listConversationDrafts,
  listGroups,
  listMyAccounts,
  listSystemRepositories,
  listSystems,
  markDraftApplied,
  replaceAgentHosts,
  replaceAgentSystems,
  updateAgent,
  updateTrigger,
} from '../../../api/generated/functions';
import type {
  AgentCreateRequest,
  AgentHostsRequest,
  AgentSystemsRequest,
  AgentUpdateRequest,
  Draft,
  DraftKind,
  SystemCreateRequest,
  TriggerCreateRequest,
  TriggerUpdateRequest,
} from '../../../api/generated/models';
import { hasProblemCode, problemMessage } from '../../../api/problem';
import { loadAll } from '../../../core/company-data';
import { Notify } from '../../../core/notify';
import { RUNTIME_LABELS } from '../../../shared/labels';
import { plural } from '../../../shared/words';
import { CODE_HOST_KINDS } from '../agents/agent-draft';
import {
  type ChangeTarget,
  type ChangeView,
  changeView,
  isChange,
  SetupChange,
  targetKey,
  targetStamp,
} from './setup-change';
import { type DraftNames, fieldText, NO_NAMES } from './setup-drafts-text';

export { type DraftNames, fieldText } from './setup-drafts-text';

/** What each kind of draft makes, as its card names it. */
export const DRAFT_KIND_LABELS: Record<DraftKind, string> = {
  AGENT: 'New agent',
  TRIGGER: 'New trigger',
  PERSONAL_SERVER: 'Your own MCP server',
  CONNECT_ACCOUNT: 'Connect your account',
  AGENT_CHANGE: 'Change an agent',
  AGENT_SYSTEMS: 'Change an agent’s systems and tools',
  AGENT_HOSTS: 'Change an agent’s network hosts',
  TRIGGER_CHANGE: 'Change a trigger',
};

const DRAFT_PREFIX = 'draft:';

/** The fields a card shows of a draft's body, by kind: the ones a person reads before applying. */
const SHOWN_FIELDS: Record<DraftKind, readonly { key: string; label: string }[]> = {
  AGENT: [
    { key: 'name', label: 'Name' },
    { key: 'handle', label: 'Handle' },
    { key: 'description', label: 'Description' },
    { key: 'runtimes', label: 'Runtimes' },
    { key: 'systems', label: 'Systems' },
    { key: 'repositories', label: 'Repositories' },
    { key: 'hosts', label: 'Network hosts' },
    { key: 'shareGroupIds', label: 'Shared with groups' },
  ],
  TRIGGER: [
    { key: 'name', label: 'Name' },
    { key: 'source', label: 'Starts on' },
    { key: 'systemId', label: 'System' },
    { key: 'schedule', label: 'Schedule' },
    { key: 'instruction', label: 'Instruction' },
    { key: 'teamGroupId', label: 'Team' },
  ],
  PERSONAL_SERVER: [
    { key: 'name', label: 'Name' },
    { key: 'baseUrl', label: 'Address' },
  ],
  CONNECT_ACCOUNT: [],
  // A change shows what it changes against the agent or trigger as it is now (SetupChange).
  AGENT_CHANGE: [],
  AGENT_SYSTEMS: [],
  AGENT_HOSTS: [],
  TRIGGER_CHANGE: [],
};

/** What starts a trigger, as its editor names it. */
const SOURCE_LABELS: Record<string, string> = {
  TRACKER: 'Events in a system',
  SCHEDULE: 'A schedule',
  CHANNEL: 'Mentions in a chat channel',
  WEBHOOK: 'A webhook',
};

/** The text of one field of a draft's body, or null when it is empty. */
function shownText(key: string, value: unknown, names: DraftNames): string | null {
  if (key === 'source' && typeof value === 'string') return SOURCE_LABELS[value] ?? value;
  if (key === 'runtimes' && Array.isArray(value)) {
    return fieldText(value.map((r) => RUNTIME_LABELS[r as keyof typeof RUNTIME_LABELS] ?? r));
  }
  return fieldText(value, names);
}

/**
 * The body a draft sends, with a trigger's `draft:<id>` agent replaced by the agent that applying
 * that draft made, at its first version; throws the reason when that draft is not applied yet.
 */
export function bodyToSend(draft: Draft, drafts: readonly Draft[]): Record<string, unknown> {
  // Every draft it needs is applied first, an account to connect included, which Apply all leaves to the person.
  const lost = lostDependencies(draft, drafts);
  if (lost.length > 0) {
    throw new Error(
      `It needs “${lost.join('” and “')}”, which was discarded, so it cannot be applied.`,
    );
  }
  for (const id of draft.dependsOn) {
    const needed = drafts.find((d) => d.id === id);
    if (needed && needed.state !== 'APPLIED') throw new Error(`Apply “${needed.title}” first.`);
  }
  const body: Record<string, unknown> = { ...draft.body };
  const agentId = body['agentId'];
  if (draft.kind === 'TRIGGER' && typeof agentId === 'string' && agentId.startsWith(DRAFT_PREFIX)) {
    const id = agentId.slice(DRAFT_PREFIX.length);
    const agentDraft = drafts.find((d) => d.id === id);
    if (!agentDraft || agentDraft.state !== 'APPLIED' || !agentDraft.objectId) {
      throw new Error(`Apply “${agentDraft?.title ?? 'the agent'}” first.`);
    }
    body['agentId'] = agentDraft.objectId;
    // The agent it made is at version 1, whatever the draft says.
    body['agentVersion'] = 1;
  }
  return body;
}

/**
 * The proposed drafts that Apply all applies, in the list's order (oldest first, so that a draft
 * comes after what it needs): each one that makes something but an account to connect, whose every
 * prerequisite is applied already or is one of these before it. A change of an agent or a trigger
 * that is there already is never one: each is read and applied on its own (ADR-0130).
 */
export function applicableDrafts(drafts: readonly Draft[]): Draft[] {
  const chosen = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const d of drafts) {
      if (
        chosen.has(d.id) ||
        d.state !== 'PROPOSED' ||
        d.kind === 'CONNECT_ACCOUNT' ||
        isChange(d)
      ) {
        continue;
      }
      const ready = d.dependsOn.every((id) => {
        const needed = drafts.find((n) => n.id === id);
        return !!needed && (needed.state === 'APPLIED' || chosen.has(id));
      });
      if (ready) {
        chosen.add(d.id);
        grew = true;
      }
    }
  }
  return drafts.filter((d) => chosen.has(d.id));
}

/** The titles of the drafts a draft needs that were discarded or are gone (by id when gone). */
export function lostDependencies(draft: Draft, drafts: readonly Draft[]): string[] {
  return draft.dependsOn
    .map((id) => ({ id, found: drafts.find((d) => d.id === id) }))
    .filter(({ found }) => !found || found.state === 'DISCARDED')
    .map(({ id, found }) => found?.title ?? id);
}

interface DraftView {
  readonly draft: Draft;
  readonly label: string;
  readonly fields: readonly { key: string; label: string; text: string }[];
  /** The proposed drafts it waits for, by title. */
  readonly waitsFor: readonly string[];
  /** The drafts it needs that were discarded or are gone: it can no longer be applied. */
  readonly lost: readonly string[];
  readonly link: readonly string[] | null;
  /** "Open what it made", or the agent or trigger it changed. */
  readonly linkText: string;
  /** A change's card, against what it changes as read now; null for a draft that makes something, and while it is read. */
  readonly change: ChangeView | null;
  /** A change whose agent or trigger is still being read: Apply waits. */
  readonly reading: boolean;
}

/**
 * The Setup assistant's drafts in its conversation (ADR-0127), for the conversation's person: each
 * a card with what it would make, the assistant's note and the fields it sets, and **Apply**, which
 * sends the body to its operation as the person (the same request as the editor's Save) and then
 * records it, or **Discard**. A trigger on an agent drafted before it waits until that agent is
 * applied. An account is connected on the Accounts page, where the person types any secret; the
 * card then records it. **Apply all** applies the proposed agents, triggers and servers in order
 * and stops at the first refusal. A change of an agent or a trigger the person has (ADR-0130) shows
 * it as it is now against what the change makes it, and is applied on its own, only while it is
 * as the card showed it. The list is read again whenever `revision` changes.
 */
@Component({
  selector: 'app-setup-drafts',
  imports: [RouterLink, NgIcon, HlmButton, HlmSpinner, SetupChange],
  providers: [provideIcons({ lucideCircleCheck, lucideCircleX, lucideWandSparkles })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @if (views().length > 0) {
      <section
        class="flex flex-col gap-3"
        aria-labelledby="setup-drafts-title"
        data-testid="setup-drafts"
      >
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h2 id="setup-drafts-title" class="flex items-center gap-2 text-sm font-bold">
            <ng-icon name="lucideWandSparkles" class="text-primary" aria-hidden="true" />
            Drafts to review
          </h2>
          <p class="text-muted-foreground text-xs">
            Nothing changes until you apply a draft. It is applied as you, as if you saved it in
            Tinfirm’s editor.
          </p>
          @if (applicable().length > 1) {
            <button
              hlmBtn
              size="sm"
              variant="outline"
              type="button"
              class="ms-auto"
              data-testid="apply-all"
              [disabled]="busy() !== null"
              (click)="applyAll()"
            >
              @if (busy() === 'all') {
                <hlm-spinner aria-hidden="true" />
              }
              Apply all ({{ applicable().length }})
            </button>
          }
        </div>

        @for (v of views(); track v.draft.id) {
          <article
            class="bg-card flex flex-col gap-2.5 rounded-xl border px-3.5 py-3 text-sm"
            [class.border-human]="v.draft.state === 'PROPOSED'"
            [attr.data-draft]="v.draft.id"
            [attr.data-state]="v.draft.state"
            [attr.aria-labelledby]="'draft-' + v.draft.id"
          >
            <div class="flex items-start gap-2.5">
              <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                <p class="text-muted-foreground text-xs font-semibold">{{ v.label }}</p>
                <h3 class="font-semibold text-pretty" [id]="'draft-' + v.draft.id">
                  {{ v.draft.title }}
                </h3>
              </div>
              @switch (v.draft.state) {
                @case ('APPLIED') {
                  <span
                    class="text-primary inline-flex shrink-0 items-center gap-1 text-xs font-semibold"
                    data-testid="draft-applied"
                  >
                    <ng-icon name="lucideCircleCheck" aria-hidden="true" />
                    Applied
                  </span>
                }
                @case ('DISCARDED') {
                  <span
                    class="text-muted-foreground inline-flex shrink-0 items-center gap-1 text-xs font-semibold"
                    data-testid="draft-discarded"
                  >
                    <ng-icon name="lucideCircleX" aria-hidden="true" />
                    Discarded
                  </span>
                }
              }
            </div>

            @if (v.draft.note) {
              <p class="text-pretty" data-testid="draft-note">{{ v.draft.note }}</p>
            }

            @if (v.draft.state === 'PROPOSED' && v.change; as change) {
              <p class="text-xs" data-testid="change-target">
                <span class="text-muted-foreground font-semibold">Changes</span>&ngsp;
                @if (v.link) {
                  <a
                    class="text-primary font-semibold underline underline-offset-4"
                    [routerLink]="v.link"
                    >{{ change.targetName }}</a
                  >
                } @else {
                  <span class="font-semibold">{{ change.targetName }}</span>
                }
              </p>
              <app-setup-change [change]="change" />
            } @else if (v.reading) {
              <p class="text-muted-foreground text-xs" data-testid="change-reading">
                Reading what it changes…
              </p>
            }

            @if (v.draft.state === 'PROPOSED' && (v.fields.length > 0 || v.change)) {
              @if (v.fields.length > 0) {
                <dl class="grid gap-x-4 gap-y-1.5 sm:grid-cols-[9rem_minmax(0,1fr)]">
                  @for (f of v.fields; track f.key) {
                    <dt class="text-muted-foreground text-xs font-semibold sm:pt-0.5">
                      {{ f.label }}
                    </dt>
                    <dd class="break-words whitespace-pre-line" [attr.data-field]="f.key">
                      {{ f.text }}
                    </dd>
                  }
                </dl>
              }
              <details class="text-xs">
                <summary class="text-muted-foreground cursor-pointer font-semibold">
                  The whole request
                </summary>
                <pre
                  class="bg-muted mt-1.5 max-h-72 overflow-auto rounded-lg p-2.5 font-mono text-xs break-words whitespace-pre-wrap"
                  >{{ json(v.draft.body) }}</pre>
              </details>
            }

            @if (v.draft.state === 'PROPOSED') {
              @if (v.change?.blocked; as blocked) {
                <p class="text-destructive text-xs text-pretty" data-testid="change-blocked">
                  {{ blocked }}
                </p>
              }
              @if (v.lost.length > 0) {
                <p class="text-destructive text-xs text-pretty" data-testid="draft-lost">
                  It needs {{ quoted(v.lost) }}, which was discarded, so it cannot be applied. Ask
                  the assistant for a new draft.
                </p>
              } @else if (v.waitsFor.length > 0) {
                <p class="text-muted-foreground text-xs" data-testid="draft-waits">
                  Apply {{ quoted(v.waitsFor) }} first.
                </p>
              }
              @if (acknowledging() === v.draft.id) {
                <p class="text-human text-xs text-pretty" data-testid="draft-open-events">
                  {{ openEventsNote() }}
                </p>
              }
              <div class="flex flex-wrap items-center gap-2">
                @if (v.draft.kind === 'CONNECT_ACCOUNT') {
                  <a
                    hlmBtn
                    size="sm"
                    data-testid="draft-connect"
                    [routerLink]="['/c', companyId(), 'accounts']"
                    [fragment]="'system-' + v.draft.body['systemId']"
                    >Connect on Accounts</a
                  >
                  <button
                    hlmBtn
                    size="sm"
                    variant="outline"
                    type="button"
                    data-testid="draft-connected"
                    [disabled]="busy() !== null || v.waitsFor.length > 0 || v.lost.length > 0"
                    (click)="recordConnected(v.draft)"
                  >
                    @if (busy() === v.draft.id) {
                      <hlm-spinner aria-hidden="true" />
                    }
                    I connected it
                  </button>
                } @else {
                  <button
                    hlmBtn
                    size="sm"
                    type="button"
                    data-testid="draft-apply"
                    [disabled]="
                      busy() !== null ||
                      v.waitsFor.length > 0 ||
                      v.lost.length > 0 ||
                      v.reading ||
                      !!v.change?.blocked
                    "
                    (click)="apply(v.draft, acknowledging() === v.draft.id)"
                  >
                    @if (busy() === v.draft.id) {
                      <hlm-spinner aria-hidden="true" />
                    }
                    {{ acknowledging() === v.draft.id ? 'Apply, open events included' : 'Apply' }}
                  </button>
                }
                <button
                  hlmBtn
                  size="sm"
                  variant="ghost"
                  type="button"
                  data-testid="draft-discard"
                  [disabled]="busy() !== null"
                  (click)="discard(v.draft)"
                >
                  Discard
                </button>
              </div>
            } @else if (v.link) {
              <a
                class="text-primary self-start text-xs font-semibold underline underline-offset-4"
                data-testid="draft-open"
                [routerLink]="v.link"
                >{{ v.linkText }}</a
              >
            }

            @if (errors()[v.draft.id]; as message) {
              <p class="text-destructive text-xs" role="alert" data-testid="draft-error">
                {{ message }}
              </p>
            }
          </article>
        }
      </section>
    } @else if (drafts.error()) {
      <p class="text-warning text-xs" role="status" data-testid="drafts-error">
        Couldn’t read the assistant’s drafts: {{ loadMessage() }}
      </p>
    }
  `,
})
export class SetupDrafts {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly conversationId = input.required<string>();
  /** Changes whenever the conversation does: the drafts are read again. */
  readonly revision = input<string>('');

  protected readonly drafts = resource({
    params: () => ({
      companyId: this.companyId(),
      conversationId: this.conversationId(),
      revision: this.revision(),
    }),
    loader: ({ params }) =>
      this.api.invoke(listConversationDrafts, {
        companyId: params.companyId,
        conversationId: params.conversationId,
      }),
  });

  /** The draft being applied or discarded, `all` for Apply all, or null. */
  protected readonly busy = signal<string | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  /** The trigger draft that would fire on open events: Apply asks again with the person's consent. */
  protected readonly acknowledging = signal<string | null>(null);
  protected readonly openEventsNote = signal('');

  private readonly items = computed<readonly Draft[]>(() =>
    this.drafts.hasValue() ? (this.drafts.value()?.items ?? []) : [],
  );

  /** What the names of the drafts' ids need: read again only when that changes, not with each reload. */
  private readonly namesWanted = computed(() => {
    const drafts = this.items();
    const naming: readonly DraftKind[] = ['AGENT', 'TRIGGER', 'AGENT_SYSTEMS', 'TRIGGER_CHANGE'];
    if (!drafts.some((d) => naming.includes(d.kind))) return null;
    const listed = (d: Draft, key: string) =>
      Array.isArray(d.body[key]) && (d.body[key] as unknown[]).length > 0;
    return [
      this.companyId(),
      drafts.some((d) => listed(d, 'repositories')) ? 'repositories' : '',
      drafts.some((d) => listed(d, 'shareGroupIds') || typeof d.body['teamGroupId'] === 'string')
        ? 'groups'
        : '',
    ].join('|');
  });

  /**
   * The names of the systems, repositories and groups the drafts name by id, as the person may see
   * them; a card shows an id it cannot name, and nothing here stops a card from showing.
   */
  private readonly names = resource({
    params: () => this.namesWanted() ?? undefined,
    loader: async ({ params }): Promise<DraftNames> => {
      const [companyId, repositories, groups] = params.split('|');
      const names = new Map<string, string>();
      const systems = await loadAll((cursor) =>
        this.api.invoke(listSystems, { companyId: companyId!, limit: 100, cursor }),
      ).catch(() => []);
      for (const system of systems) names.set(system.id, system.name);
      if (repositories) {
        for (const system of systems.filter((s) => CODE_HOST_KINDS.has(s.kind))) {
          const repos = await loadAll((cursor) =>
            this.api.invoke(listSystemRepositories, {
              companyId: companyId!,
              systemId: system.id,
              limit: 100,
              cursor,
            }),
          ).catch(() => []);
          for (const repo of repos) names.set(repo.id, repo.name);
        }
      }
      if (groups) {
        const all = await loadAll((cursor) =>
          this.api.invoke(listGroups, { companyId: companyId!, limit: 100, cursor }),
        ).catch(() => []);
        for (const group of all) names.set(group.id, group.name);
      }
      return names;
    },
  });

  /** Counts the changes applied here: what they changed is read again. */
  private readonly changed = signal(0);

  /** The agents and triggers the proposed changes change, by {@link targetKey}: read again only when that set changes. */
  private readonly targetsWanted = computed(() => {
    const keys = [
      ...new Set(
        this.items()
          .filter((d) => d.state === 'PROPOSED')
          .map(targetKey)
          .filter((k): k is string => k !== null),
      ),
    ].sort();
    return keys.length > 0 ? `${this.companyId()}|${this.changed()}|${keys.join(',')}` : null;
  });

  /**
   * What each proposed change changes, read now as the person may read it: the card compares the
   * change with it. One that cannot be read says why, and cannot be applied.
   */
  private readonly targets = resource({
    params: () => this.targetsWanted() ?? undefined,
    loader: async ({ params }): Promise<ReadonlyMap<string, ChangeTarget>> => {
      const [companyId, , keys] = params.split('|');
      const read = await Promise.all(
        keys!.split(',').map(async (key) => [key, await this.readTarget(companyId!, key)] as const),
      );
      return new Map(read);
    },
  });

  protected readonly views = computed<readonly DraftView[]>(() => {
    const drafts = this.items();
    const companyId = this.companyId();
    const names = this.names.hasValue() ? this.names.value() : NO_NAMES;
    const targets = this.targets.hasValue() ? this.targets.value() : undefined;
    return drafts.map((draft) => {
      const key = draft.state === 'PROPOSED' ? targetKey(draft) : null;
      const change = key ? changeView(draft, targets?.get(key), names) : null;
      return {
        draft,
        label: DRAFT_KIND_LABELS[draft.kind],
        fields: SHOWN_FIELDS[draft.kind]
          .map((f) => ({ ...f, text: shownText(f.key, draft.body[f.key], names) }))
          .filter((f): f is { key: string; label: string; text: string } => f.text !== null),
        waitsFor: draft.dependsOn
          .map((id) => drafts.find((d) => d.id === id))
          .filter((d): d is Draft => !!d && d.state === 'PROPOSED')
          .map((d) => d.title),
        lost: lostDependencies(draft, drafts),
        link: linkTo(companyId, draft),
        linkText: !isChange(draft)
          ? 'Open what it made'
          : draft.kind === 'TRIGGER_CHANGE'
            ? 'Open the trigger'
            : 'Open the agent',
        change,
        reading: key !== null && change === null,
      };
    });
  });

  /**
   * The proposed drafts Apply all applies, in order: every one whose prerequisites are applied or
   * applied before it by Apply all. Not an account, which the person connects, nor what needs one
   * that waits, nor one that needs a discarded draft: so that a draft that cannot be applied yet
   * never stops Apply all before the drafts that can.
   */
  protected readonly applicable = computed(() => applicableDrafts(this.items()));

  /**
   * What applying a draft made while recording it failed, kept in the browser's storage so that a reload or
   * another tab still knows it: Apply then only records it, never makes it twice.
   */
  private readonly made = madeObjects();

  protected readonly loadMessage = computed(() => problemMessage(this.drafts.error()));

  protected json(body: unknown): string {
    return JSON.stringify(body, null, 2);
  }

  protected quoted(titles: readonly string[]): string {
    return titles.map((t) => `“${t}”`).join(' and ');
  }

  protected async apply(draft: Draft, acknowledge = false): Promise<void> {
    if (this.busy() !== null) return;
    this.busy.set(draft.id);
    try {
      await this.applyOne(draft, acknowledge);
      this.notify.success('Applied', draft.title);
    } catch {
      // The card says why.
    } finally {
      this.busy.set(null);
      // What a change changes is read again, applied or refused: another card compares with it as it is now.
      if (isChange(draft)) this.changed.update((n) => n + 1);
      this.drafts.reload();
    }
  }

  protected async applyAll(): Promise<void> {
    if (this.busy() !== null) return;
    this.busy.set('all');
    let applied = 0;
    try {
      for (const draft of [...this.applicable()]) {
        await this.applyOne(draft, false);
        applied++;
      }
      this.notify.success('Applied', plural(applied, 'draft'));
    } catch {
      // The failed card says why; the ones before it are applied.
    } finally {
      this.busy.set(null);
      this.drafts.reload();
    }
  }

  protected async discard(draft: Draft): Promise<void> {
    if (this.busy() !== null) return;
    this.busy.set(draft.id);
    this.setError(draft.id, null);
    try {
      await this.api.invoke(discardDraft, { companyId: this.companyId(), draftId: draft.id });
    } catch (error) {
      this.setError(draft.id, problemMessage(error));
    } finally {
      this.busy.set(null);
      this.drafts.reload();
    }
  }

  /**
   * The person says they connected the account: recorded when their account there works, and once
   * every draft it needs is applied, as Apply records a draft.
   */
  protected async recordConnected(draft: Draft): Promise<void> {
    if (this.busy() !== null) return;
    try {
      bodyToSend(draft, this.items());
    } catch (error) {
      this.setError(draft.id, (error as Error).message);
      return;
    }
    const companyId = this.companyId();
    const systemId = String(draft.body['systemId'] ?? '');
    this.busy.set(draft.id);
    this.setError(draft.id, null);
    try {
      const accounts = await this.api.invoke(listMyAccounts, { companyId });
      const mine = accounts.items.find((a) => a.system.id === systemId);
      const account = mine?.account;
      if (!account || account.status !== 'OK') {
        this.setError(
          draft.id,
          `Your account on ${mine?.system.name ?? 'this system'} is not connected yet. Connect it on Accounts first.`,
        );
        return;
      }
      await this.api.invoke(markDraftApplied, {
        companyId,
        draftId: draft.id,
        body: { objectId: account.id },
      });
    } catch (error) {
      this.setError(draft.id, problemMessage(error));
    } finally {
      this.busy.set(null);
      this.drafts.reload();
    }
  }

  /** Sends the draft's request as the person, then records what it made; throws after saying why. */
  private async applyOne(draft: Draft, acknowledge: boolean): Promise<void> {
    const companyId = this.companyId();
    this.setError(draft.id, null);
    let objectId = this.made.get(draft.id) ?? '';
    let body: Record<string, unknown> = {};
    try {
      if (!objectId) body = bodyToSend(draft, this.items());
    } catch (error) {
      this.setError(draft.id, (error as Error).message);
      throw error;
    }
    try {
      switch (objectId ? 'MADE' : draft.kind) {
        case 'MADE':
          // Made by an earlier Apply whose record failed: only the record is sent again.
          break;
        case 'AGENT':
          objectId = (
            await this.api.invoke(createAgent, {
              companyId,
              body: body as unknown as AgentCreateRequest,
            })
          ).id;
          break;
        case 'TRIGGER':
          if (acknowledge) body['acknowledgeOpenEvents'] = true;
          objectId = (
            await this.api.invoke(createTrigger, {
              companyId,
              body: body as unknown as TriggerCreateRequest,
            })
          ).id;
          break;
        case 'PERSONAL_SERVER':
          objectId = (
            await this.api.invoke(createSystem, {
              companyId,
              body: body as unknown as SystemCreateRequest,
            })
          ).id;
          break;
        case 'AGENT_CHANGE':
        case 'AGENT_SYSTEMS':
        case 'AGENT_HOSTS':
        case 'TRIGGER_CHANGE':
          objectId = await this.applyChange(draft, body, acknowledge);
          break;
        default:
          throw new Error('Connect the account on Accounts.');
      }
    } catch (error) {
      const opensEvents = draft.kind === 'TRIGGER' || draft.kind === 'TRIGGER_CHANGE';
      if (opensEvents && hasProblemCode(error, 'OPEN_EVENTS_NOT_ACKNOWLEDGED')) {
        this.acknowledging.set(draft.id);
        this.openEventsNote.set(problemMessage(error));
        this.setError(draft.id, null);
      } else {
        this.setError(draft.id, ownMessage(error) ?? problemMessage(error));
      }
      throw error;
    }
    this.acknowledging.set(null);
    this.made.set(draft.id, objectId);
    try {
      const marked = await this.api.invoke(markDraftApplied, {
        companyId,
        draftId: draft.id,
        body: { objectId },
      });
      this.made.delete(draft.id);
      // At once, so that a draft that names this one (Apply all) finds what it made.
      this.drafts.value.update((list) =>
        list ? { items: list.items.map((d) => (d.id === marked.id ? marked : d)) } : list,
      );
    } catch (error) {
      // What it made stands: only the draft's record failed. Saying so keeps the person from applying twice.
      this.setError(
        draft.id,
        `It was made, but the draft could not be marked applied: ${problemMessage(error)} Apply again records it without making it twice.`,
      );
      throw error;
    }
  }

  /** An agent or a trigger by {@link targetKey}, or why the person cannot read it. */
  private async readTarget(companyId: string, key: string): Promise<ChangeTarget> {
    const [kind, id] = key.split(':') as [string, string];
    try {
      return kind === 'trigger'
        ? { trigger: await this.api.invoke(getTrigger, { companyId, triggerId: id }) }
        : { agent: await this.api.invoke(getAgent, { companyId, agentId: id }) };
    } catch (error) {
      return {
        error: problemMessage(error, {
          'status:404': `The ${kind} it changes is gone, or you may no longer see it.`,
        }),
      };
    }
  }

  /**
   * Sends a change as the person, only while what it changes is as the card showed it: read again
   * first, and refused when it moved, so that the person applies the change they read. Returns the
   * agent's or trigger's id, which the draft is recorded on.
   */
  private async applyChange(
    draft: Draft,
    body: Record<string, unknown>,
    acknowledge: boolean,
  ): Promise<string> {
    const companyId = this.companyId();
    const key = targetKey(draft);
    const targetId = draft.targetId;
    if (!key || !targetId) throw new Error('It names nothing to change. Discard it.');
    const shown = this.targets.hasValue() ? this.targets.value()?.get(key) : undefined;
    const now = await this.readTarget(companyId, key);
    if ('error' in now) throw new Error(now.error);
    if (targetStamp(now) !== targetStamp(shown)) {
      throw new Error(
        'It changed while you read this card, which now shows it as it is. Read the change again, then apply it.',
      );
    }
    switch (draft.kind) {
      case 'AGENT_CHANGE':
        await this.api.invoke(updateAgent, {
          companyId,
          agentId: targetId,
          body: body as AgentUpdateRequest,
        });
        break;
      case 'AGENT_SYSTEMS':
        await this.api.invoke(replaceAgentSystems, {
          companyId,
          agentId: targetId,
          body: body as unknown as AgentSystemsRequest,
        });
        break;
      case 'AGENT_HOSTS':
        await this.api.invoke(replaceAgentHosts, {
          companyId,
          agentId: targetId,
          body: body as unknown as AgentHostsRequest,
        });
        break;
      case 'TRIGGER_CHANGE':
        if (acknowledge) body['acknowledgeOpenEvents'] = true;
        await this.api.invoke(updateTrigger, {
          companyId,
          triggerId: targetId,
          body: body as TriggerUpdateRequest,
        });
        break;
    }
    return targetId;
  }

  private setError(id: string, message: string | null): void {
    this.errors.update((all) => {
      const next = { ...all };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });
  }
}

/**
 * What an Apply made before its record failed, by draft: kept for the page's whole life, whichever
 * conversation is open, and in the browser's storage too so that a reload or another tab only
 * records it. A refused storage keeps the page's.
 */
const MADE_KEY = 'tinfirm.setupDraftMade.';
const madeInPage = new Map<string, string>();

export function madeObjects() {
  const page = madeInPage;
  const stored = <T>(use: (storage: Storage) => T): T | undefined => {
    try {
      const storage = globalThis.localStorage;
      return storage ? use(storage) : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    get: (draftId: string): string | undefined =>
      page.get(draftId) ?? stored((s) => s.getItem(MADE_KEY + draftId)) ?? undefined,
    set: (draftId: string, objectId: string): void => {
      page.set(draftId, objectId);
      stored((s) => s.setItem(MADE_KEY + draftId, objectId));
    },
    delete: (draftId: string): void => {
      page.delete(draftId);
      stored((s) => s.removeItem(MADE_KEY + draftId));
    },
  };
}

/** The message of an error this card made itself, not a request's. */
function ownMessage(error: unknown): string | null {
  return error instanceof Error && !('status' in error) ? error.message : null;
}

/**
 * Where an applied draft's object is: its agent's or trigger's page, the person's accounts; for a
 * change, the agent or trigger it changes, applied or not.
 */
function linkTo(companyId: string, draft: Draft): readonly string[] | null {
  if (isChange(draft)) {
    if (!draft.targetId) return null;
    return [
      '/c',
      companyId,
      draft.kind === 'TRIGGER_CHANGE' ? 'triggers' : 'agents',
      draft.targetId,
    ];
  }
  if (draft.state !== 'APPLIED' || !draft.objectId) return null;
  switch (draft.kind) {
    case 'AGENT':
      return ['/c', companyId, 'agents', draft.objectId];
    case 'TRIGGER':
      return ['/c', companyId, 'triggers', draft.objectId];
    default:
      return ['/c', companyId, 'accounts'];
  }
}
