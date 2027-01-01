import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { Api } from '../../../api/generated/api';
import { putLicenceKey } from '../../../api/generated/functions';
import type { AdminLicence } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { cleanKey, KEY_PREFIX } from '../../../shared/licence-labels';
import { Field } from '../../../shared/place/field';
import { PANEL } from '../../../shared/place/panel';

/** A licence key to paste: one line of text, sent without the spaces a mail added. */
@Component({
  selector: 'app-licence-key-panel',
  imports: [Field, HlmButton, HlmSpinner, HlmTextarea, PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      width="narrow"
      heading="Paste a new key"
      testId="licence-key-panel"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form id="enter-key-form" novalidate (submit)="enter($event)">
        <app-field
          for="licence-key"
          label="Licence key"
          hint="One line from FLOWTIVO. More seats count at once, a renewal waits for its first day."
          [error]="error()"
        >
          <textarea
            hlmTextarea
            id="licence-key"
            class="min-h-28 font-mono text-xs break-all"
            spellcheck="false"
            autocomplete="off"
            data-testid="licence-key-input"
            [placeholder]="prefix + '…'"
            [value]="pasted()"
            (input)="paste($event)"
          ></textarea>
        </app-field>
      </form>
      <div panelFoot class="contents">
        <button hlmBtn variant="ghost" type="button" class="max-md:hidden" (click)="closed.emit()">
          Cancel
        </button>
        <button
          hlmBtn
          type="submit"
          form="enter-key-form"
          class="max-md:flex-1"
          data-testid="enter-key"
          [disabled]="entering()"
        >
          @if (entering()) {
            <hlm-spinner aria-hidden="true" />
          }
          Enter the key
        </button>
      </div>
    </app-panel>
  `,
})
export class LicenceKeyPanel {
  private readonly api = inject(Api);

  readonly open = input.required<boolean>();
  /** The keys that the server answered with. */
  readonly entered = output<AdminLicence>();
  readonly closed = output<void>();

  protected readonly prefix = KEY_PREFIX;
  protected readonly pasted = signal('');
  protected readonly entering = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    // A key that was pasted is not kept, neither while it is closed nor for the next time.
    effect(() => {
      this.open();
      untracked(() => {
        this.pasted.set('');
        this.error.set(null);
      });
    });
  }

  protected paste(event: Event): void {
    this.pasted.set((event.target as HTMLTextAreaElement).value);
    this.error.set(null);
  }

  protected async enter(event: Event): Promise<void> {
    event.preventDefault();
    if (this.entering()) return;
    const key = cleanKey(this.pasted());
    if (!key) {
      this.error.set('Paste the licence key first.');
      return;
    }
    if (!key.startsWith(KEY_PREFIX)) {
      this.error.set(
        `A licence key starts with ${KEY_PREFIX} Copy the whole key from FLOWTIVO’s email and paste it again.`,
      );
      return;
    }
    this.entering.set(true);
    this.error.set(null);
    try {
      this.entered.emit(await this.api.invoke(putLicenceKey, { body: { key } }));
    } catch (error) {
      this.error.set(problemMessage(error));
    } finally {
      this.entering.set(false);
    }
  }
}
