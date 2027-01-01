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
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { Api } from '../../../api/generated/api';
import { importAgent } from '../../../api/generated/functions';
import { problemMessage, toProblem } from '../../../api/problem';
import { InboxCounts } from '../../../core/inbox-counts';
import { ErrorAlert } from '../../../shared/error-alert';
import { Field } from '../../../shared/place/fields';
import { FileDrop } from '../../../shared/place/file-drop';
import { PANEL } from '../../../shared/place/panel';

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
  imports: [HlmButton, HlmSpinner, HlmTextarea, ErrorAlert, Field, FileDrop, ...PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="agent-import-dialog"
      [heading]="heading()"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form id="agent-import-form" class="flex flex-col gap-4" novalidate (submit)="send($event)">
        <app-error-alert class="empty:hidden" [message]="error()" testId="agent-import-error" />
        <app-file-drop
          testId="agent-import"
          icon="text"
          hint="an .agent.md"
          accept=".md,.markdown,text/markdown,text/plain"
          [chosen]="file()"
          (picked)="read($event)"
          (removed)="file.set(null)"
        />
        @if (!file()) {
          <app-field name="Or paste its text" for="agent-import-text">
            <textarea
              hlmTextarea
              id="agent-import-text"
              rows="6"
              class="max-h-72 min-h-32 w-full font-mono text-[0.8125rem]"
              spellcheck="false"
              autocomplete="off"
              placeholder="---&#10;tinfirm: agent/v1&#10;name: Issue triager"
              [attr.maxlength]="textMax"
              [value]="pasted()"
              (input)="pasted.set($any($event.target).value)"
            ></textarea>
          </app-field>
        }
        <p class="text-muted-foreground text-[0.8125rem] text-pretty">
          You check what it says first. Nothing is {{ target() ? 'changed' : 'made' }} yet.
        </p>
      </form>
      <ng-container panelFoot>
        <button hlmBtn variant="outline" type="button" (click)="closed.emit()">Cancel</button>
        <button
          hlmBtn
          type="submit"
          form="agent-import-form"
          class="max-md:flex-1"
          data-testid="agent-import-send"
          [disabled]="busy() || !text().trim()"
        >
          @if (busy()) {
            <hlm-spinner aria-hidden="true" />
          }
          Check it
        </button>
      </ng-container>
    </app-panel>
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
  /** The latest file picked: an earlier one, or one of an earlier opening, that is read after it is dropped. */
  private latestPick = 0;

  constructor() {
    effect(() => {
      this.open();
      this.latestPick++;
    });
  }

  protected async read(file: File): Promise<void> {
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
