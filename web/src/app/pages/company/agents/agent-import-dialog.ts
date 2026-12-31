import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert, lucideFileText, lucideX } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { Api } from '../../../api/generated/api';
import { importAgent } from '../../../api/generated/functions';
import { problemMessage, toProblem } from '../../../api/problem';
import { InboxCounts } from '../../../core/inbox-counts';

/** The longest text of an agent's file (`AgentImportRequest.text`). */
const TEXT_MAX = 200_000;

/** A file the person picked, read. */
interface PickedFile {
  readonly name: string;
  readonly text: string;
}

/**
 * Imports an agent's file (ADR-0139): one the person picks, or its text. The server drafts what it
 * says, a new agent or a change of `target`, and the draft's review opens: nothing is made or
 * changed here.
 */
@Component({
  selector: 'app-agent-import-dialog',
  imports: [
    NgIcon,
    HlmAlertImports,
    HlmButton,
    HlmDialogImports,
    HlmFieldImports,
    HlmSpinner,
    HlmTextarea,
  ],
  providers: [provideIcons({ lucideCircleAlert, lucideFileText, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hlm-dialog [state]="open() ? 'open' : 'closed'" (closed)="closed.emit()">
      <hlm-dialog-content
        *hlmDialogPortal="let ctx"
        class="max-h-[92svh] overflow-y-auto sm:max-w-lg"
        data-testid="agent-import-dialog"
      >
        <hlm-dialog-header>
          <h2 hlmDialogTitle>{{ heading() }}</h2>
          <p hlmDialogDescription>{{ description() }}</p>
        </hlm-dialog-header>
        <form id="agent-import-form" class="flex flex-col gap-4" novalidate (submit)="send($event)">
          @if (error(); as message) {
            <div hlmAlert variant="destructive" role="alert" data-testid="agent-import-error">
              <ng-icon name="lucideCircleAlert" aria-hidden="true" />
              <p hlmAlertDescription>{{ message }}</p>
            </div>
          }
          <input
            #picker
            type="file"
            accept=".md,.markdown,text/markdown,text/plain"
            class="sr-only"
            tabindex="-1"
            aria-hidden="true"
            data-testid="agent-import-file"
            (change)="picked($event)"
          />
          @if (file(); as f) {
            <div
              class="flex min-w-0 items-center gap-2 rounded-lg border px-3 py-2"
              data-testid="agent-import-chosen"
            >
              <ng-icon
                name="lucideFileText"
                class="text-muted-foreground shrink-0"
                aria-hidden="true"
              />
              <span class="min-w-0 flex-1 truncate font-mono text-xs">{{ f.name }}</span>
              <button
                hlmBtn
                variant="ghost"
                size="icon-sm"
                type="button"
                class="shrink-0"
                [attr.aria-label]="'Remove ' + f.name"
                (click)="file.set(null)"
              >
                <ng-icon name="lucideX" aria-hidden="true" />
              </button>
            </div>
          } @else {
            <button
              hlmBtn
              variant="outline"
              type="button"
              class="self-start max-sm:h-11 max-sm:w-full"
              data-testid="agent-import-choose"
              (click)="picker.click()"
            >
              <ng-icon name="lucideFileText" aria-hidden="true" />
              Choose a file
            </button>
            <div hlmField>
              <label hlmFieldLabel for="agent-import-text">Or paste its text</label>
              <textarea
                hlmTextarea
                id="agent-import-text"
                rows="8"
                class="max-h-72 min-h-36 font-mono text-[0.8125rem]"
                spellcheck="false"
                autocomplete="off"
                placeholder="---&#10;tinfirm: agent/v1&#10;name: Issue triager"
                [attr.maxlength]="textMax"
                [value]="pasted()"
                (input)="pasted.set($any($event.target).value)"
              ></textarea>
            </div>
          }
        </form>
        <hlm-dialog-footer>
          <button hlmBtn variant="outline" type="button" hlmDialogClose>Cancel</button>
          <button
            hlmBtn
            type="submit"
            form="agent-import-form"
            data-testid="agent-import-send"
            [disabled]="busy() || !text().trim()"
          >
            @if (busy()) {
              <hlm-spinner aria-hidden="true" />
            }
            Review it
          </button>
        </hlm-dialog-footer>
      </hlm-dialog-content>
    </hlm-dialog>
  `,
})
export class AgentImportDialog {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly inbox = inject(InboxCounts);

  readonly companyId = input.required<string>();
  readonly open = input(false);
  /** The agent the file changes; null to make a new one. */
  readonly target = input<{ readonly id: string; readonly name: string } | null>(null);
  readonly closed = output<void>();

  protected readonly textMax = TEXT_MAX;
  protected readonly busy = signal(false);
  /** Each opening starts empty. */
  protected readonly file = linkedSignal<boolean, PickedFile | null>({
    source: this.open,
    computation: () => null,
  });
  protected readonly pasted = linkedSignal<boolean, string>({
    source: this.open,
    computation: () => '',
  });
  protected readonly error = linkedSignal<boolean, string | null>({
    source: this.open,
    computation: () => null,
  });
  protected readonly text = computed(() => this.file()?.text ?? this.pasted());

  protected readonly heading = computed(() => {
    const target = this.target();
    return target ? `Import a change of ${target.name}` : 'Import an agent';
  });
  protected readonly description = computed(() => {
    const target = this.target();
    return target
      ? `A file that Tinfirm exported, edited or from elsewhere. You see what it would change on ${target.name} before anything does.`
      : 'A file that Tinfirm exported, here or in another company. You see what the agent could do before it is made.';
  });

  /** The latest file picked: an earlier one, or one of an earlier opening, that is read after it is dropped. */
  private latestPick = 0;

  constructor() {
    effect(() => {
      this.open();
      this.latestPick++;
    });
  }

  protected async picked(event: Event): Promise<void> {
    const field = event.target as HTMLInputElement;
    const file = field.files?.[0];
    // So that the same file can be picked again after it was edited.
    field.value = '';
    if (!file) return;
    this.error.set(null);
    const pick = ++this.latestPick;
    // A character takes at most four bytes: a larger file is not read at all.
    const text = file.size > TEXT_MAX * 4 ? null : await file.text();
    // Another file was picked, or the dialog was closed, while this one was read.
    if (pick !== this.latestPick) return;
    if (text === null || text.length > TEXT_MAX) {
      this.error.set(`${file.name} is too large to be an agent’s file.`);
      return;
    }
    this.file.set({ name: file.name, text });
  }

  protected async send(event: Event): Promise<void> {
    event.preventDefault();
    const text = this.text();
    if (this.busy() || !text.trim()) return;
    this.busy.set(true);
    this.error.set(null);
    const companyId = this.companyId();
    try {
      const draft = await this.api.invoke(importAgent, {
        companyId,
        body: {
          text,
          fileName: this.file()?.name.slice(-200) ?? null,
          agentId: this.target()?.id ?? null,
        },
      });
      this.inbox.refresh();
      this.closed.emit();
      void this.router.navigate(['/c', companyId, 'drafts', draft.id]);
    } catch (error) {
      const { status, detail } = toProblem(error);
      // Which line of the file is wrong, in the server's words.
      this.error.set(status === 400 && detail ? detail : problemMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
