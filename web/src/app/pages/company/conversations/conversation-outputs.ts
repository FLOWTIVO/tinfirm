import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideDownload,
  lucideExternalLink,
  lucideFileText,
  lucideGitPullRequest,
  lucideLink,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import type { Attachment, Output } from '../../../api/generated/models';
import { AttachmentPreview } from '../../../shared/files/attachment-preview';
import { attachmentUrl, fileSize } from '../../../shared/files/file-labels';
import { formatDay } from '../../../shared/time';

type ChangeRequestState = NonNullable<Output['changeRequestState']>;

/** A change request's state as its code host last said it, and its tone (DESIGN.md: green for the agent's work). */
export const CHANGE_REQUEST_STATES: Record<ChangeRequestState, { label: string; tone: string }> = {
  OPEN: { label: 'Open', tone: 'text-primary' },
  DRAFT: { label: 'Draft', tone: 'text-muted-foreground' },
  MERGED: { label: 'Merged', tone: 'text-success' },
  CLOSED: { label: 'Closed', tone: 'text-muted-foreground' },
  UNKNOWN: { label: 'State unknown', tone: 'text-muted-foreground' },
};

/** "Removed on 12 Oct 2026 under the company's retention" */
export function purgedText(at: string): string {
  return `Removed on ${formatDay(at)} under the company’s retention`;
}

/** One output as the column shows it: its document's file when it has one. */
interface OutputRow {
  readonly output: Output;
  readonly file: Attachment | null;
}

/**
 * What a conversation produced (plan §4.1, the side column), as rows under "Made by the agent"
 * and their count: the change requests the server opened after a turn pushed, with their state at
 * the code host; the documents the agent saved, each previewed in place (ADR-0047) by its name and
 * downloaded with its button; and the links it saved. Each names the turn that made it. An output
 * the company's retention removed keeps its place and says so. It reads only what it is given: the
 * conversation's `outputs` and `attachments`.
 */
@Component({
  selector: 'app-conversation-outputs',
  imports: [RouterLink, NgIcon, HlmButton, AttachmentPreview],
  providers: [
    provideIcons({
      lucideDownload,
      lucideExternalLink,
      lucideFileText,
      lucideGitPullRequest,
      lucideLink,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0', 'data-testid': 'conversation-outputs' },
  template: `
    <h2 class="px-4 pt-4 pb-2 text-[0.8125rem] font-semibold" [id]="headingId">
      Made by the agent
      @if (rows().length > 0) {
        <span class="text-muted-foreground ms-1 font-mono text-xs font-normal tabular-nums">{{
          rows().length
        }}</span>
      }
    </h2>
    @if (rows().length === 0) {
      <p
        class="text-muted-foreground px-4 pb-4 text-[0.8125rem] text-pretty"
        data-testid="outputs-empty"
      >
        Nothing yet. The change requests, documents and links the agent makes appear here.
      </p>
    } @else {
      <ul [attr.aria-labelledby]="headingId">
        @for (row of rows(); track row.output.id) {
          @let o = row.output;
          @let file = row.file && !row.file.contentPurgedAt ? row.file : null;
          <li
            class="flex min-h-14 min-w-0 items-center gap-3 border-t py-2 ps-4 pe-2"
            data-testid="output"
            [attr.data-kind]="o.kind"
            [attr.data-output-id]="o.id"
          >
            <ng-icon
              class="text-primary shrink-0 text-xl"
              [name]="icons[o.kind]"
              aria-hidden="true"
            />
            <div class="flex min-w-0 flex-1 flex-col text-[0.8125rem] leading-[1.125rem]">
              <span class="sr-only">{{ kinds[o.kind] }}:</span>
              @if (o.purgedAt) {
                <span class="text-muted-foreground italic" data-testid="output-purged">
                  {{ purged(o.purgedAt) }}
                </span>
              } @else if (o.url && o.kind !== 'DOCUMENT') {
                <a
                  class="hover:decoration-primary focus-visible:ring-ring/50 w-fit max-w-full rounded-sm text-sm leading-5 font-medium break-words underline-offset-2 outline-none hover:underline focus-visible:ring-3"
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="output-link"
                  [href]="o.url"
                  >{{ o.title || o.url }}<span class="sr-only"> (opens in a new tab)</span></a
                >
              } @else if (o.kind === 'DOCUMENT' && file) {
                <button
                  type="button"
                  class="focus-visible:ring-ring/50 w-fit max-w-full rounded-sm text-start text-sm leading-5 font-medium break-words underline-offset-2 outline-none hover:underline focus-visible:ring-3"
                  data-testid="document-preview"
                  title="Preview"
                  [attr.aria-label]="'Preview ' + (o.title || file.fileName)"
                  (click)="previewing.set(file)"
                >
                  {{ o.title || file.fileName }}
                </button>
              } @else {
                <span
                  class="text-sm leading-5 font-medium break-words"
                  data-testid="output-title"
                  >{{ o.title || row.file?.fileName || 'Untitled' }}</span
                >
              }
              <span class="text-muted-foreground min-w-0 break-words">
                @if (o.kind === 'CHANGE_REQUEST') {
                  <span class="font-mono text-xs break-all"
                    >{{ o.repositoryName ?? 'A removed repository'
                    }}{{ o.externalNumber ? '#' + o.externalNumber : '' }}</span
                  >
                  @if (o.changeRequestState; as state) {
                    ·
                    <span
                      class="font-semibold"
                      data-testid="change-request-state"
                      [class]="states[state].tone"
                      [attr.data-state]="state"
                      >{{ states[state].label }}</span
                    >
                  }
                }
                @if (o.kind === 'DOCUMENT' && row.file; as f) {
                  @if (f.contentPurgedAt) {
                    <span data-testid="document-purged"
                      >{{ f.fileName }} · {{ purged(f.contentPurgedAt) }}</span
                    >
                  } @else {
                    <span class="font-mono text-xs break-all">{{ f.fileName }}</span>
                    · {{ size(f.sizeBytes) }}
                  }
                }
                @if (o.runId) {
                  {{ o.kind === 'LINK' ? '' : '·' }}
                  <a
                    class="hover:text-foreground focus-visible:ring-ring/50 rounded-sm underline underline-offset-2 outline-none focus-visible:ring-3"
                    data-testid="output-run"
                    [routerLink]="[
                      '/c',
                      companyId(),
                      'conversations',
                      conversationId(),
                      'runs',
                      o.runId,
                    ]"
                    >turn {{ turnNumbers()[o.runId] ?? ''
                    }}<span class="sr-only">, view its run</span></a
                  >
                }
              </span>
            </div>
            @if (o.kind === 'DOCUMENT' && !o.purgedAt && file) {
              <a
                hlmBtn
                variant="ghost"
                size="icon"
                class="text-muted-foreground text-lg max-md:size-11"
                data-testid="document-download"
                title="Download"
                [href]="url(file)"
                [attr.download]="file.fileName"
                [attr.aria-label]="'Download ' + (o.title || file.fileName)"
              >
                <ng-icon name="lucideDownload" aria-hidden="true" />
              </a>
            } @else if (o.url && !o.purgedAt && o.kind !== 'DOCUMENT') {
              <!-- The same link as the name, under the thumb; the name is the one read out. -->
              <a
                hlmBtn
                variant="ghost"
                size="icon"
                class="text-muted-foreground text-lg max-md:size-11"
                target="_blank"
                rel="noopener noreferrer"
                tabindex="-1"
                aria-hidden="true"
                [href]="o.url"
              >
                <ng-icon name="lucideExternalLink" />
              </a>
            }
          </li>
        }
      </ul>
    }
    <!-- Out of the column's flow: it shows as a dialog. -->
    <app-attachment-preview
      class="absolute"
      [companyId]="companyId()"
      [conversationId]="conversationId()"
      [file]="previewing()"
      [siblings]="attachments()"
      (closed)="previewing.set(null)"
    />
  `,
})
export class ConversationOutputs {
  readonly companyId = input.required<string>();
  readonly conversationId = input.required<string>();
  readonly outputs = input<readonly Output[]>([]);
  /** The conversation's files: a document's file is one of them (`Output.attachmentId`). */
  readonly attachments = input<readonly Attachment[]>([]);
  /** The conversation's turns by run id, to say "From turn 2"; optional. */
  readonly turns = input<readonly { id: string; turnNumber: number }[]>([]);

  private static nextId = 0;
  protected readonly headingId = `conversation-outputs-${ConversationOutputs.nextId++}`;

  protected readonly icons: Record<Output['kind'], string> = {
    CHANGE_REQUEST: 'lucideGitPullRequest',
    DOCUMENT: 'lucideFileText',
    LINK: 'lucideLink',
  };
  protected readonly kinds: Record<Output['kind'], string> = {
    CHANGE_REQUEST: 'Change request',
    DOCUMENT: 'Document',
    LINK: 'Link',
  };
  protected readonly states = CHANGE_REQUEST_STATES;
  protected readonly size = fileSize;
  protected readonly purged = purgedText;

  /** The document shown in the preview dialog. */
  protected readonly previewing = signal<Attachment | null>(null);

  /** Change requests first, then documents, then links; the newest first within each. */
  protected readonly rows = computed<OutputRow[]>(() => {
    const files = new Map(this.attachments().map((a) => [a.id, a]));
    const order: Output['kind'][] = ['CHANGE_REQUEST', 'DOCUMENT', 'LINK'];
    return [...this.outputs()]
      .sort(
        (a, b) =>
          order.indexOf(a.kind) - order.indexOf(b.kind) || b.createdAt.localeCompare(a.createdAt),
      )
      .map((output) => ({
        output,
        file: output.attachmentId ? (files.get(output.attachmentId) ?? null) : null,
      }));
  });

  protected readonly turnNumbers = computed<Record<string, number>>(() =>
    Object.fromEntries(this.turns().map((t) => [t.id, t.turnNumber])),
  );

  protected url(file: Attachment): string {
    return attachmentUrl(this.companyId(), this.conversationId(), file.id);
  }
}
