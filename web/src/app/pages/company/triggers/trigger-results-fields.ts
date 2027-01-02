import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import type {
  FiringLimits,
  GroupSummary,
  SystemKind,
  TriggerAction,
} from '../../../api/generated/models';
import { FIELDS } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { Setting } from '../../../shared/place/rows';
import { plural } from '../../../shared/words';
import { MAX_ACTIONS, type TriggerDraft } from './trigger-draft';
import { ACTION_LABELS, ACTIONS_WITH_VALUE, actionsFor, actionText } from './trigger-labels';

type ActionList = 'onSuccess' | 'onFailure';

/**
 * "Team and results" of the trigger editor (plan §4.5, steps 6 and 7; the package 4 contract, §5.8
 * and §5.9): who sees its conversations and decides; whether its results are written to the issue,
 * whether the team reviews each first, and whether a new trigger starts in shadow mode (ADR-0126);
 * what it then does to the issue, which depends on the system; and how often it may fire an hour.
 */
@Component({
  selector: 'app-trigger-results-fields',
  imports: [NgIcon, HlmButton, HlmInput, HlmNativeSelectImports, Setting, ...FIELDS, ...PANEL],
  providers: [provideIcons({ lucidePlus, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-5' },
  template: `
    @let d = draft();
    @let r = d.results;
    <app-field for="trigger-team" name="Sees its conversations and decides" [hint]="teamHint()">
      <hlm-native-select
        class="w-full"
        selectId="trigger-team"
        [value]="d.teamGroupId ?? ''"
        (valueChange)="patch({ teamGroupId: $event || null })"
      >
        <option hlmNativeSelectOption value="">Only you</option>
        @for (g of groups(); track g.id) {
          <option hlmNativeSelectOption [value]="g.id" [selected]="g.id === d.teamGroupId">
            {{ g.name }}
          </option>
        }
      </hlm-native-select>
    </app-field>

    <div class="flex flex-col gap-3">
      @if (tracker()) {
        <app-switch
          inputId="trigger-comment"
          heading="Comment the result on the issue"
          note="The summary and links to what it made. A failure is said too."
          [checked]="r.comment"
          (picked)="patchResults({ comment: $event })"
        />
      }
      <app-switch
        inputId="trigger-review"
        heading="Review each result first"
        [note]="
          tracker()
            ? 'Nothing reaches the issue until the team approves it'
            : 'The team approves each result, or returns it with a note'
        "
        [checked]="r.review"
        (picked)="patchResults({ review: $event })"
      />
      @if (creating() && d.source !== 'CHANNEL') {
        <app-switch
          inputId="trigger-shadow"
          heading="Start in shadow mode"
          note="It only proposes and writes nothing outside Tinfirm. You compare with what people did, and switch it off on its page."
          [checked]="d.shadow"
          (picked)="patch({ shadow: $event })"
        />
      }
    </div>

    @if (tracker() && kinds().length) {
      <app-field name="Then" labelId="trigger-then-label">
        <ul
          class="divide-y overflow-hidden rounded-[14px] border"
          aria-labelledby="trigger-then-label"
        >
          @for (list of lists; track list.key) {
            <li>
              <button
                type="button"
                app-setting
                wrap
                [name]="list.label"
                [value]="actionsText(r[list.key])"
                [attr.data-actions]="list.key"
                (click)="open.set(list.key)"
              ></button>
            </li>
          }
        </ul>
      </app-field>
      @for (list of lists; track list.key) {
        <app-panel
          [testId]="'panel-' + list.key"
          [heading]="list.label"
          [open]="open() === list.key"
          (closed)="open.set(null)"
        >
          <div class="flex flex-col gap-2.5">
            @for (a of r[list.key]; track $index; let i = $index) {
              <div class="flex min-w-0 items-center gap-2">
                <label class="sr-only" [for]="'trigger-' + list.key + '-' + i"
                  >{{ list.label }}, action {{ i + 1 }}</label
                >
                <hlm-native-select
                  class="min-w-0 flex-1"
                  [selectId]="'trigger-' + list.key + '-' + i"
                  [value]="a.kind"
                  (valueChange)="setKind(list.key, i, $any($event))"
                >
                  @for (k of kinds(); track k) {
                    <option hlmNativeSelectOption [value]="k">{{ actionLabels[k] }}</option>
                  }
                </hlm-native-select>
                @if (withValue.has(a.kind)) {
                  <input
                    hlmInput
                    class="min-w-0 flex-1"
                    autocomplete="off"
                    maxlength="255"
                    [id]="'trigger-' + list.key + '-value-' + i"
                    [attr.aria-label]="actionLabels[a.kind] + ', ' + list.label.toLowerCase()"
                    [placeholder]="a.kind === 'TRANSITION' ? 'In review' : 'needs-review'"
                    [value]="a.value ?? ''"
                    (input)="setValue(list.key, i, $any($event.target).value)"
                  />
                }
                <button
                  hlmBtn
                  variant="ghost"
                  size="icon-sm"
                  type="button"
                  class="text-muted-foreground max-md:size-10"
                  [attr.aria-label]="'Remove ' + list.label.toLowerCase() + ' action ' + (i + 1)"
                  (click)="remove(list.key, i)"
                >
                  <ng-icon name="lucideX" aria-hidden="true" />
                </button>
              </div>
            } @empty {
              <p class="text-muted-foreground text-sm">Nothing more happens to the issue.</p>
            }
            @if (r[list.key].length < maxActions) {
              <button
                hlmBtn
                variant="outline"
                type="button"
                class="self-start"
                [attr.data-testid]="'add-' + list.key"
                (click)="add(list.key)"
              >
                <ng-icon name="lucidePlus" aria-hidden="true" />
                Add an action
              </button>
            }
          </div>
          <button panelFoot hlmBtn type="button" class="max-md:flex-1" (click)="open.set(null)">
            Done
          </button>
        </app-panel>
      }
    }

    <div class="flex min-w-0 flex-col gap-1.5">
      <div class="flex min-w-0 items-center gap-4">
        <label class="flex min-w-0 flex-1 flex-col gap-0.5" for="trigger-firings">
          <span class="text-sm font-semibold">Firings an hour at most</span>
          <span class="text-muted-foreground text-xs text-pretty" id="trigger-firings-hint">
            @if (limits(); as l) {
              Up to {{ l.max }} in this company, {{ l.default }} when empty.
            }
            What comes over it is skipped.
          </span>
        </label>
        <input
          hlmInput
          id="trigger-firings"
          class="w-20 shrink-0"
          type="number"
          min="1"
          inputmode="numeric"
          [max]="limits()?.max ?? null"
          [placeholder]="limits() ? limits()!.default + '' : ''"
          [value]="d.maxFiringsPerHour"
          [attr.aria-invalid]="!!error() || null"
          aria-describedby="trigger-firings-hint"
          (input)="patch({ maxFiringsPerHour: $any($event.target).value })"
        />
      </div>
      @if (error(); as message) {
        <p class="text-destructive text-sm" role="alert" data-error="results">{{ message }}</p>
      }
    </div>
  `,
})
export class TriggerResultsFields {
  readonly draft = model.required<TriggerDraft>();
  readonly kind = input<SystemKind | null>(null);
  readonly groups = input<readonly GroupSummary[]>([]);
  readonly limits = input<FiringLimits | null>(null);
  readonly error = input<string | null>(null);
  /** A new trigger: only then is shadow mode part of the form (ADR-0126). */
  readonly creating = input(false);

  protected readonly open = signal<ActionList | null>(null);
  protected readonly actionLabels = ACTION_LABELS;
  protected readonly withValue = ACTIONS_WITH_VALUE;
  protected readonly maxActions = MAX_ACTIONS;
  protected readonly lists: readonly { key: ActionList; label: string }[] = [
    { key: 'onSuccess', label: 'When it succeeds' },
    { key: 'onFailure', label: 'When it fails' },
  ];

  protected readonly tracker = computed(() => this.draft().source === 'TRACKER');
  protected readonly kinds = computed(() => actionsFor(this.kind()));
  protected readonly teamHint = computed(() => {
    const team = this.groups().find((g) => g.id === this.draft().teamGroupId);
    return team
      ? `${plural(team.memberCount, 'member')}. They also run it now and pause it.`
      : 'A team also decides its approvals, runs it now and pauses it.';
  });

  protected actionsText(actions: readonly TriggerAction[]): string {
    return actions.length ? actions.map(actionText).join(', ') : 'Nothing';
  }

  protected patch(change: Partial<TriggerDraft>): void {
    this.draft.update((d) => ({ ...d, ...change }));
  }

  protected patchResults(change: Partial<TriggerDraft['results']>): void {
    this.patch({ results: { ...this.draft().results, ...change } });
  }

  private setList(list: ActionList, fn: (actions: TriggerAction[]) => TriggerAction[]): void {
    this.patchResults({ [list]: fn([...this.draft().results[list]]) });
  }

  protected add(list: ActionList): void {
    this.setList(list, (actions) => [...actions, { kind: this.kinds()[0], value: null }]);
  }

  protected remove(list: ActionList, i: number): void {
    this.setList(list, (actions) => actions.filter((_, j) => j !== i));
  }

  protected setKind(list: ActionList, i: number, kind: TriggerAction['kind']): void {
    this.setList(list, (actions) =>
      actions.map((a, j) =>
        j === i ? { kind, value: ACTIONS_WITH_VALUE.has(kind) ? a.value : null } : a,
      ),
    );
  }

  protected setValue(list: ActionList, i: number, value: string): void {
    this.setList(list, (actions) => actions.map((a, j) => (j === i ? { ...a, value } : a)));
  }
}
