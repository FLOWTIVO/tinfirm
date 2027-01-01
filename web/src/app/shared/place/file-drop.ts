import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideFile, lucideFileArchive, lucideFileText, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { mediaQuery } from '../../core/media-query';

/** A device with a mouse, where a file can be dragged from another window. */
const CAN_DRAG = '(hover: hover) and (pointer: fine)';

const ICONS = { file: 'lucideFile', text: 'lucideFileText', archive: 'lucideFileArchive' };

/**
 * Where a form takes one file (ADR-0146): a wide button that opens the device's files, onto which a
 * file can be dropped; once there is one, its name, and how to take it away. The host keeps the file
 * and reads it.
 */
@Component({
  selector: 'app-file-drop',
  imports: [HlmButton, NgIcon],
  providers: [provideIcons({ lucideFile, lucideFileArchive, lucideFileText, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
  template: `
    <input
      #picker
      type="file"
      class="sr-only"
      tabindex="-1"
      aria-hidden="true"
      [accept]="accept()"
      [attr.data-testid]="testId() + '-file'"
      (change)="onPicked($event)"
    />
    @if (chosen(); as file) {
      <div
        class="flex min-h-14 min-w-0 items-center gap-3 rounded-[14px] border py-2 ps-3.5 pe-2"
        [attr.data-testid]="testId() + '-chosen'"
      >
        <ng-icon class="text-primary shrink-0 text-lg" aria-hidden="true" [name]="glyph()" />
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="truncate text-sm font-semibold">{{ file.name }}</span>
          @if (file.note) {
            <span class="text-muted-foreground text-[0.8125rem]">{{ file.note }}</span>
          }
        </span>
        <button
          hlmBtn
          variant="ghost"
          size="icon"
          type="button"
          class="text-muted-foreground shrink-0"
          [attr.aria-label]="'Remove ' + file.name"
          (click)="removed.emit()"
        >
          <ng-icon name="lucideX" aria-hidden="true" />
        </button>
      </div>
    } @else {
      <button
        type="button"
        class="bg-muted/60 hover:bg-accent focus-visible:ring-ring/50 flex w-full flex-col items-center gap-0.5 rounded-[14px] border border-dashed px-4 py-5 text-center outline-none focus-visible:ring-3"
        [class]="over() ? 'border-primary! bg-primary/10!' : ''"
        [attr.data-testid]="testId() + '-choose'"
        (click)="picker.click()"
        (dragover)="$event.preventDefault(); over.set(true)"
        (dragleave)="over.set(false)"
        (drop)="onDropped($event)"
      >
        <ng-icon class="text-primary mb-1 text-xl" aria-hidden="true" [name]="glyph()" />
        <span class="text-sm font-semibold">{{ label() }}</span>
        <span class="text-muted-foreground text-[0.8125rem] text-pretty">{{ hintText() }}</span>
      </button>
    }
  `,
})
export class FileDrop {
  readonly label = input('Choose a file');
  /** What it takes, after "or drop it here": "an .agent.md". */
  readonly hint = input('');
  readonly accept = input('');
  readonly icon = input<keyof typeof ICONS>('file');
  readonly chosen = input<{ readonly name: string; readonly note?: string } | null>(null);
  /** Before `-file` (the field), `-choose` and `-chosen`. */
  readonly testId = input('file');
  readonly picked = output<File>();
  readonly removed = output<void>();

  private readonly canDrag = mediaQuery(CAN_DRAG);
  protected readonly over = signal(false);
  protected readonly glyph = computed(() => ICONS[this.icon()]);
  protected readonly hintText = computed(() => {
    const hint = this.hint();
    if (!this.canDrag()) return hint.charAt(0).toUpperCase() + hint.slice(1);
    return hint ? `or drop it here, ${hint}` : 'or drop it here';
  });

  protected onPicked(event: Event): void {
    const field = event.target as HTMLInputElement;
    const file = field.files?.[0];
    // So that the same file can be picked again after it was edited.
    field.value = '';
    if (file) this.picked.emit(file);
  }

  protected onDropped(event: DragEvent): void {
    event.preventDefault();
    this.over.set(false);
    const file = event.dataTransfer?.files[0];
    if (file) this.picked.emit(file);
  }
}
