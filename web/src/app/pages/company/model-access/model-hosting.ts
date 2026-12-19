import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert, lucideInfo, lucidePlus } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { Api } from '../../../api/generated/api';
import { listModelHosting, putModelHosting } from '../../../api/generated/functions';
import type { ModelHosting, ModelHostingEntry } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { ErrorState } from '../../../shared/error-state';
import { MODEL_HOSTING_LABELS } from '../../../shared/security-levels';

/** The choices of a model's row: its confirmed hosting, or none (it counts as Cloud, or as its prefix's). */
const CHOICES: readonly { value: ModelHosting | ''; label: string }[] = [
  { value: '', label: 'Not confirmed' },
  { value: 'CLOUD', label: MODEL_HOSTING_LABELS.CLOUD },
  { value: 'PRIVATE_CLOUD', label: MODEL_HOSTING_LABELS.PRIVATE_CLOUD },
  { value: 'SELF_HOSTED', label: MODEL_HOSTING_LABELS.SELF_HOSTED },
];

/** A name as the server takes it: no whitespace, a `*` only at its end, never `*` alone. */
export function hostingNameError(name: string): string | null {
  const value = name.trim();
  if (!value) return 'Name a model, or a prefix ending in *.';
  if (value === '*') return 'A prefix needs at least one character before the *.';
  if (/\s/.test(value)) return 'A model name has no spaces.';
  if (value.indexOf('*') !== -1 && value.indexOf('*') !== value.length - 1) {
    return 'A * may only end a prefix (ollama/*).';
  }
  if (value.length > 200) return 'At most 200 characters.';
  return null;
}

/**
 * Model access › Where models run (ADR-0131): the hosting of each model the gateway serves, which
 * an admin confirms. Tinfirm suggests it from the gateway's deployments (LiteLLM's `/model/info`:
 * the provider and the host of each deployment's endpoint) and never applies a suggestion by
 * itself. A model nobody confirmed counts as Cloud, and so does every subscription. A prefix
 * (`ollama/*`) confirms every name it begins; a name's own row wins. Systems marked Confidential
 * need a private cloud or self-hosted model, Restricted ones a self-hosted model.
 */
@Component({
  selector: 'app-model-hosting',
  imports: [
    NgIcon,
    HlmAlertImports,
    HlmButton,
    HlmInput,
    HlmNativeSelectImports,
    HlmSkeleton,
    ErrorState,
  ],
  providers: [provideIcons({ lucideCircleAlert, lucideInfo, lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section
      class="flex flex-col gap-3"
      aria-labelledby="hosting-title"
      data-testid="model-hosting"
    >
      <div class="px-1">
        <h2 id="hosting-title" class="text-base font-bold">Where models run</h2>
        <p class="text-muted-foreground mt-0.5 max-w-3xl text-sm text-pretty">
          A system marked Confidential is read only by a model in a private cloud or a self-hosted
          one; a Restricted system only by a self-hosted model. A model counts as Cloud until an
          admin confirms where it runs, and so does every subscription. Tinfirm suggests it from the
          gateway, but only your confirmation counts.
        </p>
      </div>

      @if (hosting.isLoading() && !hosting.hasValue()) {
        <div class="flex flex-col gap-2" aria-busy="true">
          <span class="sr-only" role="status">Loading where models run…</span>
          <hlm-skeleton class="h-40 w-full rounded-xl" />
        </div>
      } @else if (hosting.error()) {
        <app-error-state
          [error]="hosting.error()"
          heading="Couldn’t load where models run"
          [messages]="{ 'status:403': 'Only owners and admins confirm where models run.' }"
          (retry)="hosting.reload()"
        />
      } @else if (hosting.value(); as list) {
        @if (list.suggestions === 'FAILED') {
          <div hlmAlert data-testid="suggestions-failed">
            <ng-icon name="lucideCircleAlert" aria-hidden="true" />
            <p hlmAlertDescription>
              The gateway’s deployments could not be read, so there are no suggestions:
              {{ list.suggestionsError || 'no answer' }}. Confirmed hostings still count.
            </p>
          </div>
        } @else if (list.suggestions === 'NONE') {
          <p class="text-muted-foreground m-0 px-1 text-xs" data-testid="suggestions-none">
            This gateway does not show its deployments: confirm each model yourself.
          </p>
        }
        <div class="bg-card rounded-xl border">
          @if (list.items.length === 0) {
            <p class="text-muted-foreground m-0 px-4 py-6 text-sm sm:px-5">
              The gateway lists no model yet. Confirm a model or a prefix below.
            </p>
          } @else {
            <ul class="m-0 flex list-none flex-col p-0" data-testid="hosting-rows">
              @for (entry of list.items; track entry.model) {
                <li
                  class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-3 last:border-b-0 sm:px-5"
                  [attr.data-model]="entry.model"
                >
                  <div class="flex min-w-0 flex-[1_1_16rem] flex-col gap-0.5">
                    <span class="font-mono text-sm break-all">{{ entry.model }}</span>
                    <span class="text-muted-foreground text-xs" data-testid="hosting-detail">
                      {{ detail(entry) }}
                    </span>
                  </div>
                  <label class="sr-only" [for]="'hosting-' + $index"
                    >Where {{ entry.model }} runs</label
                  >
                  <hlm-native-select
                    class="w-44"
                    [selectId]="'hosting-' + $index"
                    [value]="entry.hosting ?? ''"
                    [disabled]="saving() === entry.model"
                    (valueChange)="confirm(entry.model, $event ?? '')"
                  >
                    @for (choice of choices; track choice.value) {
                      <option [value]="choice.value">{{ choice.label }}</option>
                    }
                  </hlm-native-select>
                </li>
              }
            </ul>
          }
        </div>

        <form
          class="flex flex-wrap items-start gap-2 px-1"
          novalidate
          (submit)="add($event)"
          data-testid="hosting-add"
        >
          <div class="flex min-w-0 flex-[1_1_16rem] flex-col gap-1">
            <label for="hosting-new" class="sr-only">A model or a prefix</label>
            <input
              hlmInput
              id="hosting-new"
              class="font-mono"
              placeholder="A model or a prefix, such as ollama/*"
              autocomplete="off"
              [value]="name()"
              (input)="name.set($any($event.target).value)"
              [attr.aria-invalid]="nameError() ? true : null"
              [attr.aria-describedby]="nameError() ? 'hosting-new-error' : null"
            />
            @if (nameError(); as message) {
              <p
                id="hosting-new-error"
                class="text-destructive m-0 flex items-center gap-1.5 text-xs font-medium"
                role="alert"
              >
                <ng-icon name="lucideCircleAlert" size="14" aria-hidden="true" />{{ message }}
              </p>
            }
          </div>
          <label class="sr-only" for="hosting-new-choice">Where it runs</label>
          <hlm-native-select
            class="w-44"
            selectId="hosting-new-choice"
            [value]="newHosting()"
            (valueChange)="newHosting.set($any($event))"
          >
            @for (choice of addChoices; track choice.value) {
              <option [value]="choice.value">{{ choice.label }}</option>
            }
          </hlm-native-select>
          <button hlmBtn type="submit" variant="outline" [disabled]="saving() !== null">
            <ng-icon name="lucidePlus" size="16" aria-hidden="true" />
            Confirm
          </button>
        </form>
      }
    </section>
  `,
})
export class ModelHostingView {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);

  protected readonly choices = CHOICES;
  protected readonly addChoices = CHOICES.filter((choice) => choice.value !== '');

  protected readonly hosting = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(listModelHosting, { companyId }),
  });

  /** The model whose confirmation is being saved. */
  protected readonly saving = signal<string | null>(null);
  protected readonly name = signal('');
  protected readonly newHosting = signal<ModelHosting>('SELF_HOSTED');
  private readonly tried = signal(false);
  protected readonly nameError = computed(() =>
    this.tried() ? hostingNameError(this.name()) : null,
  );

  /** What a row says beside its name: what counts now, and what Tinfirm suggests. */
  protected detail(entry: ModelHostingEntry): string {
    const parts: string[] = [];
    if (entry.hosting) {
      parts.push(`Confirmed ${MODEL_HOSTING_LABELS[entry.hosting]}`);
    } else if (entry.matchedBy) {
      parts.push(`${MODEL_HOSTING_LABELS[entry.effective]} through ${entry.matchedBy}`);
    } else {
      parts.push('Counts as Cloud');
    }
    if (entry.suggested) {
      parts.push(
        `suggested ${MODEL_HOSTING_LABELS[entry.suggested]}` +
          (entry.suggestedFrom?.length ? ` (${entry.suggestedFrom.join('; ')})` : ''),
      );
    } else if (entry.suggestedFrom?.length) {
      parts.push(`no suggestion (${entry.suggestedFrom.join('; ')})`);
    }
    if (!entry.served && !entry.model.endsWith('*')) parts.push('not served by the gateway now');
    return parts.join(' · ');
  }

  protected confirm(model: string, value: string): void {
    this.save(model, value === '' ? null : (value as ModelHosting));
  }

  protected add(event: Event): void {
    event.preventDefault();
    this.tried.set(true);
    if (hostingNameError(this.name())) return;
    this.save(this.name().trim(), this.newHosting(), () => {
      this.name.set('');
      this.tried.set(false);
    });
  }

  private save(model: string, hosting: ModelHosting | null, done?: () => void): void {
    const companyId = this.current.id();
    if (!companyId) return;
    this.saving.set(model);
    this.api
      .invoke(putModelHosting, { companyId, body: { model, hosting } })
      .then((answer) => {
        this.notify.success(
          hosting
            ? `${model} confirmed as ${MODEL_HOSTING_LABELS[hosting]}`
            : `${model} counts as ${MODEL_HOSTING_LABELS[answer.hosting]} again`,
        );
        done?.();
        this.hosting.reload();
      })
      .catch((error: unknown) => {
        this.notify.error(`Couldn’t confirm where ${model} runs`, error);
        this.hosting.reload();
      })
      .finally(() => this.saving.set(null));
  }
}
