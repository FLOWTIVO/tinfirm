import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucideTrash2 } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { Option } from '../../../shared/place/fields';
import { Panel } from '../../../shared/place/panel';
import { TOOL_CHOICE_LABELS, type ToolChoice, toolChoiceOf } from './agent-changes';
import { type DraftTool, OPEN_CHANGE_REQUEST } from './agent-draft';

const NOTES: Record<ToolChoice, string> = {
  ALLOW: 'It calls the tool without asking',
  ASK: 'Each call waits for the person, or for a trigger’s team',
  TWO: 'Two other people approve each call',
};

/**
 * What an agent may do with one tool, in one control (ADR-0146): allowed, asks first, two approvers
 * (ADR-0124), or not at all. A pill with the value, which opens a menu, on a phone a sheet, that
 * says what each does.
 */
@Component({
  selector: 'app-editor-tool-choice',
  imports: [HlmButton, HlmDropdownMenuImports, NgIcon, Option, Panel],
  providers: [provideIcons({ lucideChevronDown, lucideTrash2 })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block shrink-0', '[attr.data-mode]': 'value()' },
  template: `
    @let name = title();
    @if (phone()) {
      <button
        type="button"
        aria-haspopup="dialog"
        data-testid="tool-choice"
        [class]="pill()"
        [attr.aria-label]="label()"
        (click)="open.set(true)"
      >
        {{ labels[value()] }}
        <ng-icon name="lucideChevronDown" class="text-sm" aria-hidden="true" />
      </button>
      <app-panel testId="tool-choices" [open]="open()" [heading]="name" (closed)="open.set(false)">
        <div class="flex flex-col gap-2" role="radiogroup" [attr.aria-label]="label()">
          @for (choice of choices(); track choice) {
            <app-option
              framed
              [group]="'tool-' + tool().name"
              [heading]="labels[choice]"
              [note]="notes[choice]"
              [checked]="choice === value()"
              [testId]="'choose-' + choice"
              (picked)="pick(choice)"
            />
          }
        </div>
        <button
          hlmBtn
          variant="ghost"
          type="button"
          class="text-destructive -ms-2 mt-3 h-11 px-2"
          data-testid="remove-tool"
          (click)="remove()"
        >
          <ng-icon name="lucideTrash2" aria-hidden="true" />
          Remove the tool
        </button>
      </app-panel>
    } @else {
      <button
        type="button"
        align="end"
        data-testid="tool-choice"
        [class]="pill()"
        [attr.aria-label]="label()"
        [hlmDropdownMenuTrigger]="menu"
      >
        {{ labels[value()] }}
        <ng-icon name="lucideChevronDown" class="text-sm" aria-hidden="true" />
      </button>
      <ng-template #menu>
        <hlm-dropdown-menu class="w-72" data-testid="tool-choices">
          @for (choice of choices(); track choice) {
            <button
              hlmDropdownMenuRadio
              type="button"
              class="items-start py-1.5 ps-2.5 text-start"
              [keepOpen]="false"
              [checked]="choice === value()"
              [attr.data-testid]="'choose-' + choice"
              (triggered)="pick(choice)"
            >
              <span class="flex min-w-0 flex-col">
                <span class="font-semibold">{{ labels[choice] }}</span>
                <span class="text-muted-foreground text-xs text-pretty">{{ notes[choice] }}</span>
              </span>
              <hlm-dropdown-menu-radio-indicator />
            </button>
          }
          <hlm-dropdown-menu-separator />
          <button
            hlmDropdownMenuItem
            variant="destructive"
            type="button"
            class="ps-2.5"
            data-testid="remove-tool"
            (triggered)="remove()"
          >
            <ng-icon name="lucideTrash2" aria-hidden="true" />
            Remove the tool
          </button>
        </hlm-dropdown-menu>
      </ng-template>
    }
  `,
})
export class EditorToolChoice {
  readonly tool = input.required<DraftTool>();
  /** Its system, for what a screen reader says. */
  readonly system = input.required<string>();
  /** The change gave it another value. */
  readonly changed = input(false);
  readonly chosen = output<ToolChoice>();
  readonly removed = output<void>();

  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly labels = TOOL_CHOICE_LABELS;
  protected readonly notes = NOTES;
  protected readonly open = signal(false);

  protected readonly value = computed(() => toolChoiceOf(this.tool()));
  protected readonly title = computed(() => this.tool().title || this.tool().name);
  protected readonly label = computed(
    () => `${this.title()} on ${this.system()}: ${TOOL_CHOICE_LABELS[this.value()]}`,
  );
  /** Tinfirm opens the change request itself, so that one takes a single approver. */
  protected readonly choices = computed<readonly ToolChoice[]>(() =>
    this.tool().name === OPEN_CHANGE_REQUEST ? ['ALLOW', 'ASK'] : ['ALLOW', 'ASK', 'TWO'],
  );
  protected readonly pill = computed(
    () =>
      'focus-visible:ring-ring/50 inline-flex h-10 items-center gap-1.5 rounded-full border ps-3.5 pe-3 text-[0.8125rem] font-semibold whitespace-nowrap outline-none focus-visible:ring-3 md:h-8 ' +
      (this.changed()
        ? 'bg-primary/10 text-primary border-transparent'
        : 'bg-card hover:bg-accent'),
  );

  protected pick(choice: ToolChoice): void {
    this.open.set(false);
    // Also the value it has: an "Allowed" its tool outgrew is chosen again so (I19).
    this.chosen.emit(choice);
  }

  protected remove(): void {
    this.open.set(false);
    this.removed.emit();
  }
}
