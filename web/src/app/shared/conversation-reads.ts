import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideEye } from '@ng-icons/lucide';
import { Api } from '../api/generated/api';
import { listConversationReads } from '../api/generated/functions';
import type { ConversationReader } from '../api/generated/models';
import { problemMessage } from '../api/problem';
import { Time } from './time';
import { joinWords, plural } from './words';

const WHAT_LABELS: Record<string, string> = {
  conversation: 'the conversation',
  conversations: 'the list of conversations',
  runs: 'its turns',
  'run-events': 'its transcripts',
  'run-stream': 'a live turn',
  attachments: 'its files',
  attachment: 'a file’s content',
  decisions: 'its questions and approvals',
  approval: 'a call it asks two people to approve',
};

/** What the standing notice says to the conversation's person (security review, row 18). */
export const OWNER_READS_TEXT =
  'The company’s Owner can read this conversation in full. Each read is recorded in the audit log and listed here.';

/** What a reader read, in words: "the conversation, its transcripts and a file’s content". */
export function readKindsPhrase(kinds: readonly string[]): string {
  const words = [...new Set(kinds)].map((k) => WHAT_LABELS[k] ?? k.replace(/-/g, ' '));
  return joinWords(words);
}

/**
 * Who has read it, in a few words after "The Owner can read this": "nobody has", "read once",
 * "read 3 times", "2 people read it".
 */
export function readsSummary(readers: readonly ConversationReader[]): string {
  if (readers.length === 0) return 'nobody has';
  if (readers.length > 1) return `${readers.length} people read it`;
  const reads = readers[0].reads;
  return reads === 1 ? 'read once' : `read ${plural(reads, 'time')}`;
}

let nextId = 0;

/**
 * Who read this conversation besides its person, and when (the package 6 contract, §5.6, §11;
 * `GET /conversations/{id}/reads`): each Owner who read it, and each approver who read a call of it
 * that needs two approvers (ADR-0124), how often, first and last, and what of it. Every read is recorded; the notice promises this list. The conversation page shows it for
 * the conversation's person, in its details; reading the list is not a read.
 *
 * Inputs: the company and the conversation; it reads the list itself, and again when either
 * changes, unless the list is given (`readers`). `intro` says what the list is, under its heading.
 */
@Component({
  selector: 'app-conversation-reads',
  imports: [NgIcon, Time],
  providers: [provideIcons({ lucideEye })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section
      class="flex flex-col gap-2 text-sm"
      [attr.aria-labelledby]="titleId"
      data-testid="conversation-reads"
    >
      <h2 class="flex items-center gap-1.5 text-xs font-semibold" [id]="titleId">
        <ng-icon name="lucideEye" aria-hidden="true" />
        Who else read it
      </h2>
      @if (intro(); as text) {
        <p class="text-muted-foreground text-xs text-pretty">{{ text }}</p>
      }
      <div class="flex flex-col gap-2" [class]="intro() ? 'border-t pt-2' : ''">
        @if (loading()) {
          <p class="text-muted-foreground text-xs" role="status">Loading…</p>
        } @else if (failed()) {
          <p class="text-muted-foreground text-xs">{{ error() }}</p>
        } @else if (shown().length === 0) {
          <p class="text-muted-foreground text-xs" data-testid="no-reads">
            Nobody but you has read it.
          </p>
        } @else {
          <ul class="flex flex-col gap-2">
            @for (reader of shown(); track reader.userId) {
              <li class="text-xs" [attr.data-reader]="reader.name ?? reader.userId">
                <p>
                  <span class="font-semibold">{{ reader.name ?? 'Someone' }}</span>
                  read {{ kinds(reader) }}, {{ times(reader) }}.
                </p>
                <p class="text-muted-foreground">
                  Last <app-time [value]="reader.lastReadAt" />
                  @if (reader.reads > 1) {
                    · first <app-time [value]="reader.firstReadAt" />
                  }
                </p>
              </li>
            }
          </ul>
        }
      </div>
    </section>
  `,
})
export class ConversationReads {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly conversationId = input.required<string>();
  /** The list, when the host read it already; else this reads it. */
  readonly readers = input<readonly ConversationReader[] | null>(null);
  /** What the list is, under its heading. */
  readonly intro = input<string | null>(null);

  protected readonly titleId = `conversation-reads-${nextId++}`;

  protected readonly reads = resource({
    params: () =>
      this.readers()
        ? undefined
        : { companyId: this.companyId(), conversationId: this.conversationId() },
    loader: ({ params }) => this.api.invoke(listConversationReads, params),
  });
  protected readonly shown = computed<readonly ConversationReader[]>(
    () => this.readers() ?? (this.reads.hasValue() ? (this.reads.value() ?? []) : []),
  );
  protected readonly loading = computed(
    () => !this.readers() && this.reads.isLoading() && !this.reads.hasValue(),
  );
  protected readonly failed = computed(() => !this.readers() && !!this.reads.error());
  protected readonly error = computed(() =>
    problemMessage(this.reads.error(), { 'status:404': 'Only its person sees who read it.' }),
  );

  protected kinds(reader: ConversationReader): string {
    return readKindsPhrase(reader.kinds) || 'it';
  }

  protected times(reader: ConversationReader): string {
    return reader.reads === 1 ? 'once' : plural(reader.reads, 'time');
  }
}
