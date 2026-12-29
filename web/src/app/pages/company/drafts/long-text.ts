import { ChangeDetectionStrategy, Component, computed, input, linkedSignal } from '@angular/core';

/** A text of more lines than this starts folded. */
const FOLDED_LINES = 12;
/** Lines too long to count as one: a paragraph wraps to about this many characters a line. */
const LINE_CHARACTERS = 90;

/**
 * A long text a person reads before they apply it, such as an agent's instructions: as it was
 * written, not rendered, so that nothing in it hides. More than a screenful starts folded and says
 * how much is left.
 */
@Component({
  selector: 'app-long-text',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="bg-muted overflow-hidden rounded-[10px]">
      <p
        class="px-3.5 py-3 text-sm leading-relaxed break-words whitespace-pre-wrap"
        data-testid="long-text"
        [textContent]="shown()"
      ></p>
      @if (hidden() > 0) {
        <button
          type="button"
          class="text-primary hover:bg-accent focus-visible:ring-ring/50 flex min-h-9 w-full items-center border-t px-3.5 text-start text-xs font-semibold outline-none focus-visible:ring-3 focus-visible:ring-inset max-sm:min-h-11"
          data-testid="long-text-more"
          [attr.aria-expanded]="open()"
          (click)="open.set(!open())"
        >
          {{
            open()
              ? 'Show less'
              : 'Show ' + hidden() + (hidden() === 1 ? ' more line' : ' more lines')
          }}
        </button>
      }
    </div>
  `,
})
export class LongText {
  readonly text = input.required<string>();

  protected readonly open = linkedSignal({ source: () => this.text(), computation: () => false });

  /** Where the folded text ends: a number of lines, a long one counted as the lines it wraps to. */
  private readonly fold = computed(() => {
    const lines = this.text().replace(/\r\n?/g, '\n').split('\n');
    let height = 0;
    const end = lines.findIndex((line) => {
      height += Math.max(1, Math.ceil(line.length / LINE_CHARACTERS));
      return height > FOLDED_LINES;
    });
    // At least the first line shows, however long; two lines more are shown rather than hidden.
    const at = end < 0 || lines.length - end <= 2 ? lines.length : Math.max(1, end);
    return { lines, at };
  });
  protected readonly hidden = computed(() => this.fold().lines.length - this.fold().at);
  protected readonly shown = computed(() => {
    const { lines, at } = this.fold();
    return this.open() ? this.text() : lines.slice(0, at).join('\n');
  });
}
