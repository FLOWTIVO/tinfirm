import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { deleteMyModelKey, putMyModelKey } from '../../../api/generated/functions';
import type { ModelAccessView } from '../../../api/generated/models';
import { hasProblemCode, problemMessage } from '../../../api/problem';
import { Notify } from '../../../core/notify';
import { ErrorAlert } from '../../../shared/error-alert';
import { formatDay } from '../../../shared/labels';
import { FIELDS } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';

const ERRORS = {
  'status:404': 'You have no model access in this company.',
};

/** The row of one's model key: none, and what then waits, or whose it is and its last characters. */
export function modelKeyNote(access: ModelAccessView): string {
  if (!access.keyProvided) {
    return access.canEnterOwnKey
      ? 'None. Paste one to pay with it'
      : 'None. An admin enters it for you';
  }
  const end = access.keyHint ? `Ends in ${access.keyHint}` : 'Entered';
  return access.keyProvidedBySelf ? end : `${end}, entered by an admin`;
}

/**
 * The reader's key at a gateway whose keys its team provides (ADR-0094), in a panel over You,
 * Accounts. Where the company lets members enter theirs (`canEnterOwnKey`), they paste the key the
 * gateway team gave them, which the server checks with the gateway before it keeps it, or remove the
 * one they entered; a key an admin entered is shown, not changed. The key is never shown back, only
 * its last four characters.
 */
@Component({
  selector: 'app-my-model-key',
  imports: [ErrorAlert, HlmButton, HlmInput, HlmSpinner, ...FIELDS, ...PANEL, ...ROWS],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'hidden' },
  template: `
    @let a = access();
    <app-panel
      testId="my-model-key"
      width="narrow"
      heading="Your model key"
      [open]="open()"
      (closed)="open.set(false)"
    >
      <form
        id="my-model-key-form"
        class="flex flex-col gap-4"
        novalidate
        (submit)="$event.preventDefault(); save()"
      >
        <p class="text-[0.9375rem] text-pretty">
          The key your gateway team made for you. It pays for your work. Its budget and models are
          set at the gateway.
        </p>
        <app-error-alert testId="my-model-key-error" [message]="error()" />
        @if (a.keyProvided) {
          <dl class="-my-1.5" data-testid="my-model-key-state">
            <div app-fact name="Ends in">{{ a.keyHint ?? 'Not known' }}</div>
            <div app-fact name="Entered">
              {{ day() ? day() + ', ' : '' }}{{ a.keyProvidedBySelf ? 'by you' : 'by an admin' }}
            </div>
          </dl>
        } @else {
          <p class="text-muted-foreground text-sm" data-testid="my-model-key-state">
            You have none yet: the work it pays for waits until one is entered.
          </p>
        }
        @if (a.canEnterOwnKey) {
          <app-field
            for="my-model-key"
            hint="Kept in the company’s vault and never shown again."
            hintId="my-model-key-hint"
            [name]="a.keyProvided ? 'A new key in its place' : 'Key'"
          >
            <input
              hlmInput
              id="my-model-key"
              type="password"
              class="font-mono max-md:h-11"
              autocomplete="new-password"
              spellcheck="false"
              placeholder="Paste it here"
              aria-describedby="my-model-key-hint"
              [value]="key()"
              [attr.aria-invalid]="error() ? 'true' : null"
              (input)="key.set($any($event.target).value)"
            />
          </app-field>
        } @else if (a.keyProvided) {
          <p class="text-muted-foreground text-sm">An admin entered it; ask them to change it.</p>
        } @else {
          <p class="text-muted-foreground text-sm">Ask an admin to enter it.</p>
        }
      </form>
      @if (a.canEnterOwnKey && a.keyProvided) {
        <button
          panelFoot
          hlmBtn
          variant="destructive"
          type="button"
          class="md:me-auto"
          data-testid="remove-my-key"
          [disabled]="busy()"
          (click)="remove()"
        >
          Remove
        </button>
      } @else if (a.canEnterOwnKey) {
        <button
          panelFoot
          hlmBtn
          variant="outline"
          type="button"
          class="max-md:flex-1"
          (click)="open.set(false)"
        >
          Cancel
        </button>
      }
      @if (a.canEnterOwnKey) {
        <button
          panelFoot
          hlmBtn
          type="submit"
          form="my-model-key-form"
          class="max-md:flex-1"
          data-testid="save-my-key"
          [disabled]="busy() || !key().trim()"
        >
          @if (busy()) {
            <hlm-spinner aria-hidden="true" />
          }
          Save
        </button>
      }
    </app-panel>
  `,
})
export class MyModelKey {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly open = model(false);
  readonly companyId = input.required<string>();
  readonly access = input.required<ModelAccessView>();
  readonly changed = output<ModelAccessView>();

  /** The key lives only here: it is dropped when the panel closes. */
  protected readonly key = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly day = () => formatDay(this.access().keyProvidedAt);

  constructor() {
    effect(() => {
      this.open();
      untracked(() => {
        this.key.set('');
        this.error.set(null);
      });
    });
  }

  protected async save(): Promise<void> {
    const key = this.key().trim();
    if (!key || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const updated = await this.api.invoke(putMyModelKey, {
        companyId: this.companyId(),
        body: { key },
      });
      this.open.set(false);
      this.changed.emit(updated);
      this.notify.success('Your key is saved', 'The gateway accepted it.');
    } catch (error) {
      this.error.set(
        hasProblemCode(error, 'MODEL_KEY_REFUSED')
          ? 'The gateway refused this key. Check it with your gateway team.'
          : problemMessage(error, ERRORS),
      );
    } finally {
      this.busy.set(false);
    }
  }

  protected async remove(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const updated = await this.api.invoke(deleteMyModelKey, { companyId: this.companyId() });
      this.open.set(false);
      this.changed.emit(updated);
      this.notify.success('Your key is removed', 'Your work waits until a key is entered again.');
    } catch (error) {
      this.error.set(problemMessage(error, ERRORS));
    } finally {
      this.busy.set(false);
    }
  }
}
