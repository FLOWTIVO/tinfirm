import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  model,
  resource,
  signal,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { Api } from '../../../api/generated/api';
import { listTriggers } from '../../../api/generated/functions';
import { problemMessage } from '../../../api/problem';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { FIELDS } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { joinWords, plural } from '../../../shared/words';
import { type DraftHears, MAX_HEARS, MAX_ROUNDS } from './trigger-draft';

/** One trigger as the list offers it: another tracker trigger, or one heard that the reader does not see. */
interface HearsRow {
  readonly id: string;
  readonly name: string;
  readonly detail: string | null;
}

/**
 * The other triggers a tracker trigger also hears (ADR-0140), such as a review and the agent whose
 * change it reviews: up to five of the tracker triggers the reader sees, and after how many rounds
 * a person is asked. One it hears already that the reader does not see stays until it is unticked.
 */
@Component({
  selector: 'app-trigger-hears-field',
  imports: [HlmButton, HlmNativeSelectImports, ListSkeleton, ...FIELDS, ...PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 flex-col gap-1.5', 'data-testid': 'trigger-hears' },
  template: `
    @let d = draft();
    <span class="text-[0.8125rem] font-semibold" id="trigger-hears-label">Other triggers</span>
    <button
      app-pick
      more
      id="trigger-hears-open"
      aria-labelledby="trigger-hears-label trigger-hears-open"
      [value]="heard() || 'Hears no other trigger'"
      [note]="heard() ? 'Asks a person after ' + plural(d.maxRounds, 'round') : ''"
      (click)="open.set(true)"
    ></button>

    <app-panel
      testId="hears-panel"
      heading="Hear other triggers"
      description="What other agents comment and push fires nothing, unless you let it hear them: then a review and its fixes wake each other."
      [open]="open()"
      (closed)="open.set(false)"
    >
      @if (triggers.isLoading() && !triggers.hasValue()) {
        <app-list-skeleton [rows]="2" />
      } @else if (triggers.error()) {
        <p class="text-destructive text-sm" role="alert">{{ error() }}</p>
      } @else if (rows().length === 0) {
        <p class="text-muted-foreground text-sm" data-testid="no-hears">
          There is no other trigger on a tracker that you see.
        </p>
      } @else {
        <div class="flex flex-col" role="group" aria-label="Triggers it hears">
          @for (t of rows(); track t.id) {
            <app-option
              many
              [heading]="t.name"
              [note]="t.detail"
              [checked]="picked().has(t.id)"
              [disabled]="full() && !picked().has(t.id)"
              [attr.data-hears]="t.id"
              (picked)="toggle(t, $event)"
            />
          }
        </div>
        @if (full()) {
          <p class="text-muted-foreground pt-1 text-xs">At most {{ max }} triggers.</p>
        }
      }
      @if (d.triggers.length) {
        <app-field
          class="pt-4"
          for="trigger-max-rounds"
          name="Ask a person after"
          hint="So often may other agents wake it on one issue or change request. Then the inbox asks you and the team whether it goes on; what a person does there starts the count again."
        >
          <hlm-native-select
            selectId="trigger-max-rounds"
            [value]="'' + d.maxRounds"
            (valueChange)="setRounds($any($event))"
          >
            @for (n of rounds; track n) {
              <option hlmNativeSelectOption [value]="'' + n">
                {{ n }} {{ n === 1 ? 'round' : 'rounds' }}
              </option>
            }
          </hlm-native-select>
        </app-field>
        @if (firesOnce()) {
          <p class="text-muted-foreground pt-3 text-xs text-pretty" data-testid="hears-once">
            It fires once per issue, so other agents wake it only on a change request that its own
            conversation opened. For more, choose “Every time”.
          </p>
        }
      }
      <button
        panelFoot
        hlmBtn
        type="button"
        class="max-md:flex-1"
        data-testid="hears-done"
        (click)="open.set(false)"
      >
        Done
      </button>
    </app-panel>
  `,
})
export class TriggerHearsField {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);

  readonly draft = model.required<DraftHears>();
  /** The trigger being changed, which never hears itself. */
  readonly triggerId = input<string | null>(null);
  /** Whether it fires once per issue. */
  readonly firesOnce = input(false);

  protected readonly open = signal(false);
  protected readonly plural = plural;
  /** "Hears “Review each change request”"; empty while it hears none. */
  protected readonly heard = computed(() => {
    const names = this.draft().triggers.map((t) =>
      t.name ? `“${t.name}”` : 'a trigger you do not see',
    );
    return names.length ? `Hears ${joinWords(names)}` : '';
  });
  protected readonly max = MAX_HEARS;
  protected readonly rounds = Array.from({ length: MAX_ROUNDS }, (_, i) => i + 1);

  protected readonly triggers = resource({
    params: () => {
      const companyId = this.current.id();
      return companyId ? { companyId } : undefined;
    },
    loader: ({ params }) =>
      loadAll((cursor) => this.api.invoke(listTriggers, { ...params, limit: 100, cursor })),
  });
  protected readonly error = computed(() => problemMessage(this.triggers.error()));

  protected readonly picked = computed(() => new Set(this.draft().triggers.map((t) => t.id)));
  protected readonly full = computed(() => this.draft().triggers.length >= MAX_HEARS);

  protected readonly rows = computed<HearsRow[]>(() => {
    const seen = (this.triggers.hasValue() ? this.triggers.value() : [])
      .filter((t) => t.source === 'TRACKER' && t.id !== this.triggerId())
      .map((t) => ({
        id: t.id,
        name: t.name,
        detail: [t.agentName, t.systemName].filter(Boolean).join(' · ') || null,
      }));
    const known = new Set(seen.map((t) => t.id));
    const unseen = this.draft()
      .triggers.filter((t) => !known.has(t.id))
      .map((t) => ({ id: t.id, name: t.name ?? 'A trigger you do not see', detail: null }));
    return [...seen, ...unseen];
  });

  protected toggle(row: HearsRow, on: boolean): void {
    this.draft.update((d) => ({
      ...d,
      triggers: on
        ? d.triggers.length >= MAX_HEARS || d.triggers.some((t) => t.id === row.id)
          ? d.triggers
          : [...d.triggers, { id: row.id, name: row.name }]
        : d.triggers.filter((t) => t.id !== row.id),
    }));
  }

  protected setRounds(value: string): void {
    this.draft.update((d) => ({ ...d, maxRounds: Number(value) || d.maxRounds }));
  }
}
