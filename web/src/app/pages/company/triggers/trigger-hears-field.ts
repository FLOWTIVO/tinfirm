import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  model,
  resource,
} from '@angular/core';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { Api } from '../../../api/generated/api';
import { listTriggers } from '../../../api/generated/functions';
import { problemMessage } from '../../../api/problem';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { ListSkeleton } from '../../../shared/list-skeleton';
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
  imports: [HlmNativeSelectImports, ListSkeleton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 flex-col gap-2', 'data-testid': 'trigger-hears' },
  template: `
    @let d = draft();
    <span class="text-sm font-medium" id="trigger-hears-label"
      >Also hear other triggers
      <span class="text-muted-foreground font-normal">(optional)</span></span
    >
    <p class="text-muted-foreground text-xs" id="trigger-hears-hint">
      What another trigger’s agent comments and pushes fires nothing by itself. Tick a trigger to
      hear its agent like a person, so that a review and its fixes wake each other. A comment on a
      change request that this trigger’s conversation opened continues that conversation.
    </p>
    @if (triggers.isLoading() && !triggers.hasValue()) {
      <app-list-skeleton [rows]="2" />
    } @else if (triggers.error()) {
      <p class="text-destructive text-sm" role="alert">{{ error() }}</p>
    } @else if (rows().length === 0) {
      <p class="text-muted-foreground text-sm" data-testid="no-hears">
        There is no other trigger on a tracker that you see.
      </p>
    } @else {
      <ul
        class="flex max-h-72 flex-col divide-y overflow-y-auto rounded-lg border"
        aria-labelledby="trigger-hears-label"
      >
        @for (t of rows(); track t.id) {
          <li class="min-w-0 px-3 py-2.5 text-sm" [attr.data-hears]="t.id">
            <label class="flex min-w-0 items-start gap-2">
              <input
                type="checkbox"
                class="accent-primary mt-0.5 size-4 shrink-0"
                [checked]="picked().has(t.id)"
                [disabled]="full() && !picked().has(t.id)"
                (change)="toggle(t, $any($event.target).checked)"
              />
              <span class="flex min-w-0 flex-col">
                <span class="font-medium break-words">{{ t.name }}</span>
                @if (t.detail) {
                  <span class="text-muted-foreground text-xs break-words">{{ t.detail }}</span>
                }
              </span>
            </label>
          </li>
        }
      </ul>
      @if (full()) {
        <p class="text-muted-foreground text-xs">At most {{ max }} triggers.</p>
      }
    }
    @if (d.triggers.length) {
      <div class="flex min-w-0 flex-col gap-1.5">
        <label class="text-sm font-medium" for="trigger-max-rounds">Ask a person after</label>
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
        <p class="text-muted-foreground text-xs">
          How often other agents may wake it on one issue or change request. Then it waits, and the
          inbox asks you and its team whether it goes on. What a person does there that fires one of
          them starts the count again.
        </p>
      </div>
      @if (firesOnce()) {
        <p class="text-muted-foreground text-xs" data-testid="hears-once">
          It fires once per issue, so other agents wake it only on a change request that its own
          conversation opened. For more, choose “Every time”.
        </p>
      }
    }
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
