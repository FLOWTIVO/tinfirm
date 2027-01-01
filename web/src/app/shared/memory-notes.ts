import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  resource,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideTrash2 } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../api/generated/api';
import {
  acceptTriggerMemoryNote,
  clearMyAgentMemory,
  clearTriggerMemory,
  deleteMyAgentMemoryNote,
  deleteTriggerMemoryNote,
  getMyAgentMemory,
  getTriggerMemory,
} from '../api/generated/functions';
import type { Agent, MemoryNote, MemoryNotes as Memory } from '../api/generated/models';
import { problemMessage } from '../api/problem';
import { ConfirmDialog } from './confirm-dialog';
import { ErrorAlert } from './error-alert';
import { ListSkeleton } from './list-skeleton';
import { Fold } from './place/fold';
import { Time } from './time';
import { plural } from './words';

/** Whose memory: the reader's own of an agent, or a trigger's (ADR-0063). */
export type MemoryOwner =
  | { readonly kind: 'person'; readonly agentId: string }
  | { readonly kind: 'trigger'; readonly triggerId: string };

/** The parts of the agent the panel names notes by; null when the reader cannot read the agent. */
export type MemoryAgent = Pick<Agent, 'name' | 'systems' | 'repositories' | 'memoryAllowed'>;

/** The accepted notes about one thing: the owner in general, a system or a repository. */
export interface MemoryGroup {
  readonly key: string;
  readonly title: string;
  readonly notes: readonly MemoryNote[];
}

/**
 * The accepted notes grouped as the prompt reads them: general first, then each system and each
 * repository in the agent's order, and last what the agent no longer uses.
 */
export function memoryGroups(
  notes: readonly MemoryNote[],
  agent: MemoryAgent | null,
  general: string,
): MemoryGroup[] {
  const keyOf = (n: MemoryNote) =>
    n.about === 'SYSTEM'
      ? `system:${n.systemId}`
      : n.about === 'REPOSITORY'
        ? `repository:${n.repositoryId}`
        : 'general';
  const order = [
    'general',
    ...(agent?.systems ?? []).map((s) => `system:${s.systemId}`),
    ...(agent?.repositories ?? []).map((r) => `repository:${r.repositoryId}`),
  ];
  const groups = new Map<string, MemoryNote[]>();
  for (const note of notes) {
    if (note.state !== 'ACTIVE') continue;
    const key = keyOf(note);
    groups.set(key, [...(groups.get(key) ?? []), note]);
  }
  const rank = (key: string) => {
    const i = order.indexOf(key);
    return i < 0 ? order.length : i;
  };
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([key, list]) => ({
      key,
      title: key === 'general' ? general : `About ${aboutName(list[0], agent)}`,
      notes: list,
    }));
}

/** What a note is about, by the agent's names: "acme/shop", "Jira", "you". */
export function aboutName(note: MemoryNote, agent: MemoryAgent | null): string {
  const gone = agent ? ' the agent no longer uses' : '';
  if (note.about === 'SYSTEM') {
    return agent?.systems.find((s) => s.systemId === note.systemId)?.name ?? `a system${gone}`;
  }
  if (note.about === 'REPOSITORY') {
    return (
      agent?.repositories.find((r) => r.repositoryId === note.repositoryId)?.name ??
      `a repository${gone}`
    );
  }
  return 'its owner';
}

const numbers = new Intl.NumberFormat('en');

/**
 * A memory of an agent (ADR-0063): the notes the agent keeps for the reader, or for a trigger, in
 * its own words. The reader deletes one note or all of them; a trigger's audience (its author, its
 * team, OWNER and ADMIN) also accepts or rejects what the trigger's conversations proposed, the
 * only orange here (DESIGN.md, the scarce orange rule). It reads and acts on its own; `revision`
 * reads it again (after a save that turned memory on or off), `changed` says it changed.
 */
@Component({
  selector: 'app-memory-notes',
  imports: [
    ConfirmDialog,
    RouterLink,
    NgIcon,
    HlmButton,
    HlmSpinner,
    ErrorAlert,
    Fold,
    ListSkeleton,
    Time,
  ],
  providers: [provideIcons({ lucideCheck, lucideTrash2 })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <section
      class="scroll-mt-20 divide-y outline-none"
      id="memory"
      tabindex="-1"
      aria-labelledby="memory-title"
      data-testid="memory-notes"
    >
      <h2 class="sr-only" id="memory-title">What it remembers</h2>
      <app-error-alert class="block empty:hidden" [message]="error()" testId="memory-error" />

      @if (memory(); as m) {
        @if (proposals().length > 0) {
          <div data-testid="memory-proposals">
            <h3
              class="text-human flex min-h-10 items-center border-b px-4 text-[0.8125rem] font-semibold @2xl:px-4.5"
            >
              {{ proposals().length }} {{ proposals().length === 1 ? 'note waits' : 'notes wait' }}
              for review
            </h3>
            <ul class="divide-y">
              @for (n of proposals(); track n.number) {
                <li
                  class="flex min-w-0 flex-col gap-1.5 px-4 py-3 @2xl:px-4.5"
                  [attr.data-note]="n.number"
                >
                  <p class="text-[0.9375rem] leading-6 wrap-anywhere">{{ n.text }}</p>
                  <p class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]">
                    About {{ about(n) }}, <app-time [value]="n.updatedAt" />
                    @if (n.conversationId) {
                      ·
                      <a
                        class="underline underline-offset-2"
                        [routerLink]="['/c', companyId(), 'conversations', n.conversationId]"
                        >its conversation</a
                      >
                    }
                  </p>
                  @if (n.replaces; as replaced) {
                    <p
                      class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] wrap-anywhere"
                      data-testid="replaces"
                    >
                      In place of {{ replacedText(replaced) }}
                    </p>
                  }
                  <div class="flex gap-2 pt-1">
                    <button
                      hlmBtn
                      variant="outline"
                      type="button"
                      class="max-md:flex-1"
                      data-testid="accept-note"
                      [disabled]="busy()"
                      (click)="accept(n)"
                    >
                      @if (pending() === n.number) {
                        <hlm-spinner aria-hidden="true" />
                      } @else {
                        <ng-icon name="lucideCheck" aria-hidden="true" />
                      }
                      Keep it
                    </button>
                    <button
                      hlmBtn
                      variant="ghost"
                      type="button"
                      class="max-md:flex-1"
                      data-testid="reject-note"
                      [disabled]="busy()"
                      (click)="remove(n.number)"
                    >
                      Reject
                    </button>
                  </div>
                </li>
              }
            </ul>
          </div>
        }

        @if (offNote(); as note) {
          <p
            class="text-muted-foreground px-4 py-3 text-[0.8125rem] leading-[1.125rem] text-pretty @2xl:px-4.5"
            data-testid="memory-off"
          >
            {{ note }}
          </p>
        }

        @if (m.inEffect || m.notes.length > 0) {
          <div
            class="text-muted-foreground flex min-h-10 flex-wrap items-center justify-between gap-x-3 px-4 py-2 text-[0.8125rem] leading-[1.125rem] @2xl:px-4.5"
            data-testid="memory-usage"
          >
            <span class="font-semibold">It remembers</span>
            <span
              ><span class="tabular-nums">{{ format(m.characters) }}</span> of
              <span class="tabular-nums">{{ format(m.maxCharacters) }}</span> characters
              @if (m.compactedAt) {
                · tidied up <app-time [value]="m.compactedAt" />
              }
            </span>
          </div>
        }

        @for (g of groups(); track g.key) {
          <app-fold
            [name]="g.title"
            [value]="countOf(g)"
            [open]="owner().kind === 'person'"
            [attr.data-group]="g.key"
          >
            <ul class="divide-y">
              @for (n of g.notes; track n.number) {
                <li
                  class="flex min-w-0 items-center justify-between gap-2 py-2"
                  [attr.data-note]="n.number"
                >
                  <div class="flex min-w-0 flex-col">
                    <p class="text-sm leading-5 wrap-anywhere">{{ n.text }}</p>
                    <p class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]">
                      Used <app-time [value]="n.usedAt" />
                      @if (n.conversationId) {
                        ·
                        <a
                          class="underline underline-offset-2"
                          [routerLink]="['/c', companyId(), 'conversations', n.conversationId]"
                          >where it learned it</a
                        >
                      }
                    </p>
                  </div>
                  <button
                    hlmBtn
                    variant="ghost"
                    size="icon"
                    type="button"
                    class="text-muted-foreground hover:text-destructive -me-2 shrink-0"
                    data-testid="delete-note"
                    [attr.aria-label]="'Delete: ' + n.text"
                    [disabled]="busy()"
                    (click)="confirm.set({ kind: 'note', note: n })"
                  >
                    <ng-icon name="lucideTrash2" aria-hidden="true" />
                  </button>
                </li>
              }
            </ul>
          </app-fold>
        } @empty {
          @if (proposals().length === 0 && m.inEffect) {
            <p
              class="text-muted-foreground px-4 py-5 text-sm text-pretty @2xl:px-4.5"
              data-testid="memory-empty"
            >
              {{ emptyText() }}
            </p>
          }
        }

        <p
          class="text-muted-foreground px-4 py-3 text-[0.8125rem] leading-[1.125rem] text-pretty @2xl:px-4.5"
        >
          {{ intro() }}
        </p>

        @if (m.notes.length > 0) {
          <div class="px-2 py-2 @2xl:px-2.5">
            <button
              hlmBtn
              variant="ghost"
              type="button"
              class="text-destructive hover:text-destructive"
              data-testid="clear-memory"
              [disabled]="busy()"
              (click)="confirm.set({ kind: 'clear' })"
            >
              {{
                m.notes.length === 1 ? 'Delete the note' : 'Delete all ' + m.notes.length + ' notes'
              }}
            </button>
          </div>
        }
      } @else if (loadError()) {
        <p class="text-destructive px-4 py-3 text-sm" role="alert" data-testid="memory-load-error">
          {{ loadError() }}
          <button hlmBtn variant="link" size="sm" type="button" (click)="res.reload()">
            Try again
          </button>
        </p>
      } @else {
        <app-list-skeleton class="block p-4" [rows]="2" />
      }
    </section>

    @let clearing = confirm()?.kind === 'clear';
    <app-confirm-dialog
      [open]="!!confirm()"
      [heading]="clearing ? 'Delete every note?' : 'Delete this note?'"
      [confirmLabel]="clearing ? 'Delete all' : 'Delete note'"
      [busy]="busy()"
      confirmTestId="confirm-memory-delete"
      (confirm)="confirmDelete()"
      (closed)="confirm.set(null)"
    >
      @if (clearing) {
        {{ agentName() }} forgets all {{ memory()?.notes?.length }} notes{{
          owner().kind === 'trigger' ? ', the proposals among them' : ''
        }}. Memory stays {{ memory()?.inEffect ? 'on' : 'off' }}. You can’t undo this.
      } @else {
        {{ agentName() }} forgets “{{ confirmed()?.text }}”. You can’t undo this.
      }
    </app-confirm-dialog>
  `,
})
export class MemoryNotesPanel {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly owner = input.required<MemoryOwner>();
  /** The agent, for the names of what notes are about; null when the reader cannot read it. */
  readonly agent = input<MemoryAgent | null>(null);
  /** Bumped by the page to read the memory again. */
  readonly revision = input(0);
  /** The memory after the reader deleted, rejected or accepted a note. */
  readonly changed = output<Memory>();

  protected readonly res = resource({
    params: () => ({ companyId: this.companyId(), owner: this.owner(), revision: this.revision() }),
    loader: ({ params: { companyId, owner } }) =>
      owner.kind === 'person'
        ? this.api.invoke(getMyAgentMemory, { companyId, agentId: owner.agentId })
        : this.api.invoke(getTriggerMemory, { companyId, triggerId: owner.triggerId }),
  });
  /** The memory as last read, or as the last action answered it. */
  protected readonly memory = linkedSignal<Memory | null>(() =>
    this.res.hasValue() ? (this.res.value() ?? null) : null,
  );
  protected readonly loadError = computed(() =>
    this.res.error() ? problemMessage(this.res.error()) : null,
  );

  protected readonly busy = signal(false);
  /** The note an accept is waiting on. */
  protected readonly pending = signal<number | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly confirm = signal<
    { kind: 'clear' } | { kind: 'note'; note: MemoryNote } | null
  >(null);
  protected readonly confirmed = computed(() => {
    const c = this.confirm();
    return c?.kind === 'note' ? c.note : null;
  });

  protected readonly agentName = computed(() => this.agent()?.name ?? 'The agent');
  private readonly person = computed(() => this.owner().kind === 'person');

  protected readonly intro = computed(() =>
    this.person()
      ? `Written by ${this.agentName()} in your conversations, in its own words. A conversation gets only the notes it needs. Only you see them.`
      : `Written by ${this.agentName()} in the trigger’s conversations, in its own words. A note waits for the trigger’s team before later conversations read it; one not reviewed in 30 days goes.`,
  );
  protected readonly offNote = computed(() => {
    const m = this.memory();
    if (!m || m.inEffect) return null;
    if (this.agent()?.memoryAllowed === false) {
      return `${this.agentName()}’s editor does not allow memory: these notes are kept, but no conversation reads or writes them.`;
    }
    return this.person()
      ? 'Memory is off: your conversations neither read nor write notes.'
      : 'Memory is off for this trigger: its conversations neither read nor write notes. Its author turns it on in the trigger’s settings.';
  });
  protected readonly emptyText = computed(
    () => `No notes yet. ${this.agentName()} writes one when it learns something worth keeping.`,
  );

  protected readonly proposals = computed(() =>
    (this.memory()?.notes ?? []).filter((n) => n.state === 'PROPOSED'),
  );
  protected readonly groups = computed(() =>
    memoryGroups(this.memory()?.notes ?? [], this.agent(), this.person() ? 'About you' : 'General'),
  );

  protected about(note: MemoryNote): string {
    if (note.about === 'GENERAL') return this.person() ? 'you' : 'the trigger';
    return aboutName(note, this.agent());
  }

  /** "4 notes · Briefs are in English": how many, and the first of a group that stands closed. */
  protected countOf(group: MemoryGroup): string {
    const count = plural(group.notes.length, 'note');
    return this.owner().kind === 'person' ? count : `${count} · ${group.notes[0].text}`;
  }

  /** What a proposal replaces: the accepted note's text, or that it is gone. */
  protected replacedText(number: number): string {
    const text = this.memory()?.notes.find(
      (n) => n.number === number && n.state === 'ACTIVE',
    )?.text;
    return text ? `“${text}”` : 'a note that is gone';
  }

  protected format(n: number): string {
    return numbers.format(n);
  }

  protected async confirmDelete(): Promise<void> {
    const c = this.confirm();
    if (!c) return;
    if (c.kind === 'clear') await this.clear();
    else await this.remove(c.note.number);
    this.confirm.set(null);
  }

  protected async accept(note: MemoryNote): Promise<void> {
    const owner = this.owner();
    if (owner.kind !== 'trigger') return;
    this.pending.set(note.number);
    await this.act(() =>
      this.api.invoke(acceptTriggerMemoryNote, {
        companyId: this.companyId(),
        triggerId: owner.triggerId,
        noteNumber: note.number,
      }),
    );
    this.pending.set(null);
  }

  /** Deletes a note, or rejects a proposal: the same call. */
  protected async remove(noteNumber: number): Promise<void> {
    const owner = this.owner();
    const companyId = this.companyId();
    await this.act(() =>
      owner.kind === 'person'
        ? this.api.invoke(deleteMyAgentMemoryNote, {
            companyId,
            agentId: owner.agentId,
            noteNumber,
          })
        : this.api.invoke(deleteTriggerMemoryNote, {
            companyId,
            triggerId: owner.triggerId,
            noteNumber,
          }),
    );
  }

  private async clear(): Promise<void> {
    const owner = this.owner();
    const companyId = this.companyId();
    await this.act(() =>
      owner.kind === 'person'
        ? this.api.invoke(clearMyAgentMemory, { companyId, agentId: owner.agentId })
        : this.api.invoke(clearTriggerMemory, { companyId, triggerId: owner.triggerId }),
    );
  }

  private async act(fn: () => Promise<Memory>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const memory = await fn();
      this.memory.set(memory);
      this.changed.emit(memory);
    } catch (error) {
      this.error.set(problemMessage(error));
      this.res.reload();
    } finally {
      this.busy.set(false);
    }
  }
}
