import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import type { SystemKind } from '../../../api/generated/models';
import { Pick } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { Values } from '../../../shared/place/values';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import {
  conditionsOf,
  type DraftConditionGroup,
  emptyConditionGroup,
  MAX_CONDITION_GROUPS,
} from './trigger-draft';
import { hasWorkflow, isBitbucket, isJira } from './trigger-labels';
import { conditionWords } from './trigger-rule';

type ConditionField = keyof Omit<DraftConditionGroup, 'authors'>;

const CONDITION_ROWS: readonly {
  readonly field: ConditionField;
  readonly label: string;
  readonly what: string;
  readonly only?: 'workflow' | 'jira' | 'labels';
}[] = [
  { field: 'types', label: 'Type is one of', what: 'a type', only: 'jira' },
  { field: 'notTypes', label: 'Type is none of', what: 'a type', only: 'jira' },
  { field: 'statuses', label: 'Status is one of', what: 'a status', only: 'workflow' },
  { field: 'notStatuses', label: 'Status is none of', what: 'a status', only: 'workflow' },
  { field: 'labels', label: 'Has a label of', what: 'a label', only: 'labels' },
  { field: 'notLabels', label: 'Has no label of', what: 'a label', only: 'labels' },
];

const AUTHORS: readonly SegmentedOption[] = [
  { value: '', label: 'Anyone' },
  { value: 'PEOPLE', label: 'People' },
  { value: 'TINFIRM', label: 'Tinfirm', title: 'A conversation made it' },
];

/**
 * What must hold for an event to fire the trigger (plan §4.5, step 1): one field that says it in
 * words, and a panel with its groups. All of a group must fit, any of the groups is enough, and a
 * group shows only the conditions it has until the others are asked for.
 */
@Component({
  selector: 'app-trigger-conditions-field',
  imports: [NgIcon, HlmButton, Pick, Segmented, Values, ...PANEL],
  providers: [provideIcons({ lucidePlus, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 flex-col gap-1.5', 'data-testid': 'trigger-conditions' },
  template: `
    <span class="text-[0.8125rem] font-semibold" id="trigger-conditions-label">Only when</span>
    <button
      app-pick
      more
      id="trigger-only-when"
      aria-labelledby="trigger-conditions-label trigger-only-when"
      [value]="words()[0] ?? 'Every such event'"
      [note]="words().length > 1 ? 'Or: ' + words().slice(1).join('; or: ') : ''"
      (click)="show()"
    ></button>

    <app-panel
      testId="conditions-panel"
      heading="Only when"
      description="All of these must fit. Without a condition, every event fires it."
      [open]="open()"
      (closed)="close()"
    >
      <div class="flex flex-col gap-3">
        @for (g of groups(); track $index; let gi = $index) {
          @if (gi > 0) {
            <p class="text-muted-foreground text-center text-xs font-semibold">or when</p>
          }
          <div class="divide-y rounded-[14px] border" [attr.data-group]="gi">
            @for (row of rowsOf(gi); track row.field) {
              <div class="flex min-w-0 flex-col gap-1.5 px-3.5 py-3">
                <label
                  class="text-[0.8125rem] font-semibold"
                  [for]="'trigger-cond-' + gi + '-' + row.field"
                  >{{ row.label }}</label
                >
                <app-values
                  [inputId]="'trigger-cond-' + gi + '-' + row.field"
                  [placeholder]="'Add ' + row.what"
                  [add]="'Add ' + row.what"
                  [value]="g[row.field]"
                  (valueChange)="setField(gi, row.field, $event)"
                />
              </div>
            }
            <div class="flex min-w-0 flex-col items-start gap-1.5 px-3.5 py-3">
              <span class="text-[0.8125rem] font-semibold" [id]="'trigger-authors-' + gi"
                >Made by</span
              >
              <app-segmented
                [inputId]="'trigger-cond-' + gi + '-authors'"
                [labelledBy]="'trigger-authors-' + gi"
                [options]="authors"
                [value]="g.authors"
                (valueChange)="set(gi, { authors: $any($event) })"
              />
            </div>
            <div class="flex items-center">
              @if (hidden(gi)) {
                <button
                  type="button"
                  class="text-primary hover:bg-accent focus-visible:ring-ring/50 flex min-h-11 flex-1 items-center gap-2 rounded-b-[14px] px-3.5 text-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-inset"
                  [attr.data-testid]="'more-conditions-' + gi"
                  (click)="reveal(gi)"
                >
                  <ng-icon name="lucidePlus" aria-hidden="true" />
                  {{ moreLabel() }}
                </button>
              }
              @if (groups().length > 1) {
                <button
                  hlmBtn
                  variant="ghost"
                  type="button"
                  class="text-muted-foreground ms-auto"
                  [attr.aria-label]="'Remove condition group ' + (gi + 1)"
                  (click)="remove(gi)"
                >
                  <ng-icon name="lucideX" aria-hidden="true" />
                  Remove
                </button>
              }
            </div>
          </div>
        }
        @if (groups().length < max) {
          <button
            hlmBtn
            variant="outline"
            type="button"
            class="self-center"
            data-testid="add-condition-group"
            (click)="add()"
          >
            <ng-icon name="lucidePlus" aria-hidden="true" />
            Or when
          </button>
        }
      </div>
      <button
        panelFoot
        hlmBtn
        type="button"
        class="max-md:flex-1"
        data-testid="conditions-done"
        (click)="close()"
      >
        Done
      </button>
    </app-panel>
  `,
})
export class TriggerConditionsField {
  readonly conditions = model.required<readonly DraftConditionGroup[]>();
  readonly kind = input<SystemKind | null | undefined>(null);

  protected readonly open = signal(false);
  protected readonly authors = AUTHORS;
  protected readonly max = MAX_CONDITION_GROUPS;
  /** The groups whose every condition shows. */
  private readonly revealed = signal<ReadonlySet<number>>(new Set());

  /** What the panel shows: a group to fill in, where there is none yet. */
  protected readonly groups = computed(() =>
    this.conditions().length ? this.conditions() : [emptyConditionGroup()],
  );
  protected readonly words = computed(() =>
    conditionsOf(this.conditions()).map(conditionWords).filter(Boolean),
  );
  private readonly rows = computed(() => {
    const kind = this.kind();
    return CONDITION_ROWS.filter((row) => {
      if (row.only === 'labels') return !isBitbucket(kind);
      return row.only === 'jira' ? isJira(kind) : hasWorkflow(kind);
    });
  });
  protected readonly moreLabel = computed(() =>
    isJira(this.kind())
      ? 'Status, label or type'
      : hasWorkflow(this.kind())
        ? 'Status or label'
        : 'Label',
  );

  protected rowsOf(i: number) {
    const group = this.groups()[i];
    return this.revealed().has(i) ? this.rows() : this.rows().filter((row) => !!group[row.field]);
  }

  protected hidden(i: number): boolean {
    return this.rowsOf(i).length < this.rows().length;
  }

  /** A group without any condition opens with all it can ask for. */
  protected show(): void {
    this.revealed.set(
      new Set(this.groups().flatMap((g, i) => (this.rows().some((r) => g[r.field]) ? [] : [i]))),
    );
    this.open.set(true);
  }

  protected reveal(i: number): void {
    this.revealed.update((shown) => new Set([...shown, i]));
  }

  /** A group left empty asks nothing, so it goes. */
  protected close(): void {
    this.open.set(false);
    const full = this.conditions().filter((g) => Object.values(g).some((text) => !!text.trim()));
    if (full.length !== this.conditions().length) this.conditions.set(full);
  }

  protected add(): void {
    const groups = this.groups();
    this.conditions.set([...groups, emptyConditionGroup()]);
    this.reveal(groups.length);
  }

  protected remove(i: number): void {
    this.conditions.set(this.groups().filter((_, j) => j !== i));
    this.revealed.update(
      (shown) => new Set([...shown].filter((j) => j !== i).map((j) => (j > i ? j - 1 : j))),
    );
  }

  protected set(i: number, change: Partial<DraftConditionGroup>): void {
    this.conditions.set(this.groups().map((g, j) => (j === i ? { ...g, ...change } : g)));
  }

  protected setField(i: number, field: ConditionField, text: string): void {
    this.set(i, { [field]: text });
    // A field just emptied stays, to be filled again.
    if (!text) this.reveal(i);
  }
}
