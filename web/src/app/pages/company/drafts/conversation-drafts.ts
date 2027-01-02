import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideWandSparkles } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSheetImports } from '@spartan-ng/helm/sheet';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import type { Draft } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { ApplyDrafts } from './apply-drafts';
import { DraftCard } from './draft-card';
import { DraftDesk } from './draft-desk';
import { DraftLine } from './draft-line';
import { DraftReview } from './draft-review';
import { applicableDrafts } from './drafts';

/**
 * The Setup assistant's drafts in its conversation (ADR-0127), for the conversation's person. One
 * that waits is a card with what it makes, to apply at once; several are a line each, so that the
 * thread stays readable, and so are the decided ones. Each opens its review in a sheet beside the
 * thread, which on a phone is the whole screen. The list is read again whenever `revision` changes;
 * the drafts page has the same drafts with everyone else's.
 */
@Component({
  selector: 'app-conversation-drafts',
  imports: [
    RouterLink,
    NgIcon,
    HlmButton,
    HlmSheetImports,
    HlmSpinner,
    ApplyDrafts,
    DraftCard,
    DraftLine,
    DraftReview,
  ],
  providers: [DraftDesk, provideIcons({ lucideWandSparkles })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @if (drafts().length > 0) {
      <section
        class="overflow-hidden rounded-[14px] border"
        aria-label="Drafts"
        data-testid="conversation-drafts"
        [class.border-human/40]="desk.waiting().length > 0"
      >
        @if (only(); as d) {
          <app-draft-card [companyId]="companyId()" [draft]="d" (opened)="openId.set(d.id)" />
        } @else {
          <div class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-3.5 py-2.5">
            <ng-icon name="lucideWandSparkles" class="text-primary shrink-0" aria-hidden="true" />
            <div class="flex min-w-0 flex-1 basis-48 flex-col">
              <h2 class="text-sm font-bold">
                @if (desk.waiting().length > 0) {
                  {{ desk.waiting().length }} drafts to review
                } @else {
                  Its drafts
                }
              </h2>
              <p class="text-muted-foreground text-xs">
                @if (desk.waiting().length > 0) {
                  Nothing changes until you apply one.
                } @else {
                  You decided all of them.
                }
              </p>
            </div>
            @if (applicable().length > 1) {
              <button
                hlmBtn
                size="sm"
                variant="outline"
                type="button"
                class="max-sm:h-10"
                data-testid="apply-all"
                [disabled]="desk.busy() !== null"
                (click)="asked.set(applicable())"
              >
                @if (desk.busy() === 'all') {
                  <hlm-spinner aria-hidden="true" />
                }
                {{
                  applicable().length === desk.waiting().length
                    ? 'Apply all ' + applicable().length
                    : 'Apply ' + applicable().length + ' new'
                }}
              </button>
            }
          </div>
        }
        @if (lines().length > 0) {
          <ul class="divide-y" [class.border-t]="only()">
            @for (d of lines(); track d.id) {
              <li>
                <button
                  type="button"
                  class="hover:bg-accent focus-visible:ring-ring/50 flex min-h-14 w-full px-3.5 py-2.5 outline-none focus-visible:ring-3 focus-visible:ring-inset"
                  data-testid="draft-line"
                  [attr.data-draft]="d.id"
                  [attr.data-state]="d.state"
                  (click)="openId.set(d.id)"
                >
                  <app-draft-line
                    [draft]="d"
                    [drafts]="desk.drafts()"
                    [failed]="!!desk.errors()[d.id]"
                  />
                </button>
              </li>
            }
          </ul>
          <a
            class="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex min-h-9 items-center border-t px-3.5 text-xs font-semibold outline-none focus-visible:ring-3 focus-visible:ring-inset max-sm:min-h-11"
            data-testid="all-drafts"
            [routerLink]="['/c', companyId(), 'drafts']"
            >All your drafts</a
          >
        }
      </section>
    } @else if (desk.error()) {
      <p class="text-warning text-xs" role="status" data-testid="drafts-error">
        Couldn’t read the assistant’s drafts: {{ loadMessage() }}
      </p>
    }

    <app-apply-drafts [drafts]="asked()" (apply)="applyAll()" (closed)="asked.set([])" />

    <hlm-sheet side="right" [state]="open() ? 'open' : 'closed'" (closed)="openId.set(null)">
      <hlm-sheet-content
        *hlmSheetPortal="let ctx"
        class="gap-0 overflow-clip p-0 data-[side=right]:w-full data-[side=right]:sm:w-[min(42rem,92vw)] data-[side=right]:sm:max-w-none"
        data-testid="draft-sheet"
      >
        <h2 hlmSheetTitle class="sr-only">Review a draft</h2>
        @if (open(); as d) {
          <app-draft-review
            class="[&_header]:pe-12"
            [companyId]="companyId()"
            [draft]="d"
            [showConversation]="false"
            (opened)="openId.set($event.id)"
          />
        }
      </hlm-sheet-content>
    </hlm-sheet>
  `,
})
export class ConversationDrafts {
  protected readonly desk = inject(DraftDesk);

  readonly companyId = input.required<string>();
  readonly conversationId = input.required<string>();
  /** Changes whenever the conversation does: the drafts are read again. */
  readonly revision = input<string>('');

  protected readonly openId = signal<string | null>(null);
  protected readonly open = computed<Draft | null>(() => {
    const id = this.openId();
    return id ? this.desk.find(id) : null;
  });
  protected readonly drafts = this.desk.drafts;
  /** The one that waits, as a card. */
  protected readonly only = computed(() => {
    const waiting = this.desk.waiting();
    return waiting.length === 1 ? waiting[0] : null;
  });
  /** The others, a line each. */
  protected readonly lines = computed(() => this.drafts().filter((d) => d.id !== this.only()?.id));
  protected readonly applicable = computed(() => applicableDrafts(this.drafts()));
  /** What "Apply all" asks about before it applies. */
  protected readonly asked = signal<readonly Draft[]>([]);
  protected readonly loadMessage = computed(() => problemMessage(this.desk.error()));

  constructor() {
    effect(() => {
      const place = {
        companyId: this.companyId(),
        conversationId: this.conversationId(),
        revision: this.revision(),
      };
      untracked(() => this.desk.look(place));
    });
  }

  /** Applies the new things in order; the first refused one opens, with why. */
  protected async applyAll(): Promise<void> {
    this.asked.set([]);
    const refused = await this.desk.applyAll('all', this.drafts());
    if (refused) this.openId.set(refused.id);
  }
}
