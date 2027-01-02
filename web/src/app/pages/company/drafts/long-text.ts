import { ChangeDetectionStrategy, Component, computed, input, linkedSignal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight } from '@ng-icons/lucide';

/** A text of more lines than this starts folded. */
const FOLDED_LINES = 6;
/** Lines too long to count as one: a paragraph wraps to about this many characters a line. */
const LINE_CHARACTERS = 90;

/**
 * A long text a person reads before they apply it, such as an agent's instructions: as it was
 * written, not rendered, so that nothing in it hides. More than a few lines start folded and say
 * how many lines there are.
 */
@Component({
  selector: 'app-long-text',
  imports: [NgIcon],
  providers: [provideIcons({ lucideChevronRight })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block rounded-[14px] border px-3.5 py-3' },
  template: `
    <p
      class="text-sm leading-[1.3125rem] wrap-anywhere whitespace-pre-wrap"
      data-testid="long-text"
      [textContent]="shown()"
    ></p>
    @if (hidden() > 0) {
      <button
        type="button"
        class="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 -ms-0.5 mt-1 -mb-1.5 flex min-h-9 items-center gap-2 rounded-md pe-2 text-[0.8125rem] font-semibold outline-none focus-visible:ring-3 max-md:min-h-11"
        data-testid="long-text-more"
        [attr.aria-expanded]="open()"
        (click)="open.set(!open())"
      >
        <ng-icon
          name="lucideChevronRight"
          class="shrink-0 text-base transition-transform duration-150 motion-reduce:transition-none"
          aria-hidden="true"
          [class.rotate-90]="open()"
        />
        {{ open() ? 'Show less' : 'All ' + lines() + ' lines' }}
      </button>
    }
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
  protected readonly lines = computed(() => this.fold().lines.length);
  protected readonly hidden = computed(() => this.fold().lines.length - this.fold().at);
  protected readonly shown = computed(() => {
    const { lines, at } = this.fold();
    return this.open() ? this.text() : lines.slice(0, at).join('\n');
  });
}
