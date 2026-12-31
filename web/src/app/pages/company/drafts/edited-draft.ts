import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideInfo, lucidePencil } from '@ng-icons/lucide';
import { Api } from '../../../api/generated/api';
import { listDrafts, markDraftApplied } from '../../../api/generated/functions';
import type { Draft, DraftKind } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { InboxCounts } from '../../../core/inbox-counts';
import { Notify } from '../../../core/notify';
import { isChange } from './draft-change';
import { type DraftFacts, factsWanted, NO_FACTS, readFacts } from './draft-reads';
import { bodyToSend, draftedBy, madeObjects } from './drafts';

/** A draft as an editor takes it: with the body it would send now, and what that names by id. */
export interface OpenedDraft {
  readonly draft: Draft;
  readonly body: Draft['body'];
  readonly facts: DraftFacts;
}

/**
 * The draft an editor is filled from, "Edit first" (ADR-0132, `?draftId=`): the agent and trigger
 * editors each provide one. `open` reads it, once, for a kind that editor saves; `saved` records it
 * as applied once the editor saved, with what that made or changed. A draft that was decided
 * meanwhile, or whose agent is not made yet, leaves the editor as it is and says why.
 */
@Injectable()
export class EditedDraft {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly inbox = inject(InboxCounts);

  private readonly current = signal<{ companyId: string; draft: Draft } | null>(null);
  readonly draft = computed(() => this.current()?.draft ?? null);
  readonly loading = signal(false);
  /** Why the editor is not filled from the draft it was opened with. */
  readonly problem = signal<string | null>(null);
  /** Back to the draft, while the editor is filled from one. */
  readonly back = computed(() => {
    const current = this.current();
    return current ? ['/c', current.companyId, 'drafts', current.draft.id] : null;
  });

  async open(
    companyId: string,
    draftId: string,
    kinds: readonly DraftKind[],
    targetId: string | null,
  ): Promise<OpenedDraft | null> {
    this.loading.set(true);
    this.problem.set(null);
    this.current.set(null);
    try {
      const { items } = await this.api.invoke(listDrafts, { companyId });
      const draft = items.find((d) => d.id === draftId);
      const refused = whyNot(draft, kinds, targetId);
      if (!draft || refused) {
        this.problem.set(refused);
        return null;
      }
      const body = bodyToSend(draft, items);
      const wanted = factsWanted(companyId, draft);
      const facts = wanted ? await readFacts(this.api, wanted) : NO_FACTS;
      this.current.set({ companyId, draft });
      return { draft, body, facts };
    } catch (error) {
      const own = error instanceof Error && !('status' in error);
      this.problem.set(own ? error.message : problemMessage(error));
      return null;
    } finally {
      this.loading.set(false);
    }
  }

  /** The editor saved: the draft is applied, by what it made or changed. */
  async saved(objectId: string): Promise<void> {
    const current = this.current();
    if (!current) return;
    const { companyId, draft } = current;
    const made = madeObjects();
    // Kept until it is recorded, so that the draft's page then only records it: it never makes it
    // twice, nor sends a change again over what the person saved here.
    made.set(draft.id, objectId);
    try {
      await this.api.invoke(markDraftApplied, {
        companyId,
        draftId: draft.id,
        body: { objectId },
      });
      made.delete(draft.id);
    } catch (error) {
      this.notify.error('Saved, but the draft still shows as waiting', error);
    }
    this.inbox.refresh();
  }
}

function whyNot(
  draft: Draft | undefined,
  kinds: readonly DraftKind[],
  targetId: string | null,
): string | null {
  if (!draft) return 'The draft this was opened from is gone.';
  if (draft.state !== 'PROPOSED') {
    return `The draft “${draft.title}” was ${draft.state === 'APPLIED' ? 'applied' : 'discarded'} already.`;
  }
  if (!kinds.includes(draft.kind) || (draft.targetId ?? null) !== targetId) {
    return `The draft “${draft.title}” is not one of this form.`;
  }
  if (madeObjects().get(draft.id)) {
    return `The draft “${draft.title}” was applied, but not recorded yet: mark it as applied on its page.`;
  }
  return null;
}

/**
 * Above an editor filled from a draft: whose it is, and that nothing is saved yet; or why the editor
 * is not filled from it.
 */
@Component({
  selector: 'app-edited-draft',
  imports: [RouterLink, NgIcon],
  providers: [provideIcons({ lucideInfo, lucidePencil })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block empty:hidden' },
  template: `
    @if (edited.draft(); as d) {
      <p
        class="bg-card flex items-start gap-2 rounded-xl border px-4 py-3 text-sm text-pretty"
        data-testid="edited-draft"
      >
        <ng-icon name="lucidePencil" class="text-primary mt-0.5 shrink-0" aria-hidden="true" />
        <span class="min-w-0">
          You adjust {{ what() }}. Nothing is saved until you press
          {{ change() ? 'Save' : 'Create' }}, which applies the draft as you leave it here.
          <a
            class="text-primary focus-visible:ring-ring/50 rounded-sm font-semibold whitespace-nowrap underline underline-offset-4 outline-none focus-visible:ring-3"
            [routerLink]="edited.back()"
            >Back to the draft</a
          >
        </span>
      </p>
    } @else if (edited.problem(); as message) {
      <p
        class="bg-card text-muted-foreground flex items-start gap-2 rounded-xl border px-4 py-3 text-sm text-pretty"
        role="status"
        data-testid="edited-draft-problem"
      >
        <ng-icon name="lucideInfo" class="mt-0.5 shrink-0" aria-hidden="true" />
        {{ message }} The form below starts without it.
      </p>
    }
  `,
})
export class EditedDraftNote {
  protected readonly edited = inject(EditedDraft);
  protected readonly what = computed(() => {
    const d = this.edited.draft();
    switch (d?.source) {
      case 'CLIENT':
        return `what ${draftedBy(d)} drafted`;
      case 'IMPORT':
        return `what ${d.fileName ?? 'the text you imported'} says`;
      default:
        return 'what the Setup assistant drafted';
    }
  });
  protected readonly change = computed(() => {
    const d = this.edited.draft();
    return !!d && isChange(d);
  });
}
