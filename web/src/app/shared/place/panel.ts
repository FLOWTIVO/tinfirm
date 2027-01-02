import { NgTemplateOutlet } from '@angular/common';
import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  contentChild,
  Directive,
  DOCUMENT,
  effect,
  inject,
  input,
  output,
} from '@angular/core';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmSheetImports } from '@spartan-ng/helm/sheet';
import { mediaQuery, PHONE_SCREEN } from '../../core/media-query';

/** Marks the buttons at the foot of an `app-panel`. */
// A slot's name, as an attribute.
// eslint-disable-next-line @angular-eslint/directive-selector
@Directive({ selector: '[panelFoot]' })
export class PanelFoot {}

/** `CloseWatcher`, which TypeScript's DOM does not know yet: one request to close, by key or gesture. */
interface WithCloseWatcher {
  readonly CloseWatcher?: new () => { onclose: (() => void) | null; destroy(): void };
}

/** A row of a panel that does something: an icon and what it does, of a thumb's height on a phone. */
export const PANEL_ACTION =
  'hover:bg-accent focus-visible:ring-ring/50 -mx-2 flex min-h-11 items-center gap-2.5 rounded-lg px-2 text-start text-sm font-semibold outline-none focus-visible:ring-3 disabled:opacity-50 md:min-h-9';

const WIDTHS = {
  narrow: 'w-[27.5rem]',
  normal: 'w-[32.5rem]',
  wide: 'w-[45rem]',
};

/**
 * What opens over a page (ADR-0146): a sheet from the bottom of a phone, a dialog in the middle of
 * a wider screen. Its title and its foot (`panelFoot`) stay, and what is between them scrolls. For a
 * short form, a filter, or the details of one row; a question before a step that cannot be undone is
 * `app-confirm-dialog`.
 *
 * On a phone the way back closes it too. The host keeps the state: it sets `open`, and closes on
 * `closed`. A form's submit button stands in the foot and names its form (`form="…"`).
 */
@Component({
  selector: 'app-panel',
  imports: [HlmDialogImports, HlmSheetImports, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // It opens over the page: where it stands in the page it takes no room, a gap included.
  host: { class: 'hidden' },
  template: `
    <ng-template #inside>
      @if (description(); as text) {
        <p class="text-muted-foreground px-4 pb-2 text-sm text-pretty md:px-5">{{ text }}</p>
      }
      <div
        class="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        [class]="bare() ? '' : 'px-4 pt-1 pb-4 md:px-5 md:pb-5'"
      >
        <ng-content />
      </div>
      @if (foot()) {
        <div
          class="flex shrink-0 items-center gap-2.5 border-t px-4 pt-3 pb-4 max-md:[&_[hlmBtn]]:h-[46px] md:justify-end md:px-5 md:py-3"
        >
          <ng-content select="[panelFoot]" />
        </div>
      }
    </ng-template>
    @if (phone()) {
      <hlm-sheet side="bottom" [state]="open() ? 'open' : 'closed'" (closed)="closed.emit()">
        <hlm-sheet-content
          *hlmSheetPortal="let ctx"
          class="max-h-[92dvh] gap-0 rounded-t-[20px]"
          [attr.data-testid]="testId()"
        >
          <h2 hlmSheetTitle class="shrink-0 truncate py-3.5 ps-4 pe-14 text-lg font-bold">
            {{ heading() }}
          </h2>
          <ng-container [ngTemplateOutlet]="inside" />
        </hlm-sheet-content>
      </hlm-sheet>
    } @else {
      <hlm-dialog [state]="open() ? 'open' : 'closed'" (closed)="closed.emit()">
        <hlm-dialog-content
          *hlmDialogPortal="let ctx"
          class="flex max-h-[min(52rem,calc(100dvh-3rem))] max-w-[calc(100vw-3rem)]! flex-col gap-0 overflow-clip p-0"
          [class]="widths[width()]"
          [attr.data-testid]="testId()"
        >
          <h2
            hlmDialogTitle
            class="shrink-0 truncate pt-4 pb-2 ps-5 pe-14 text-[1.0625rem] font-bold"
          >
            {{ heading() }}
          </h2>
          <ng-container [ngTemplateOutlet]="inside" />
        </hlm-dialog-content>
      </hlm-dialog>
    }
  `,
})
export class Panel {
  readonly open = input.required<boolean>();
  readonly heading = input.required<string>();
  readonly description = input<string>();
  readonly width = input<keyof typeof WIDTHS>('normal');
  /** The content brings its own padding: rows from edge to edge. */
  readonly bare = input(false, { transform: booleanAttribute });
  readonly testId = input<string>();
  readonly closed = output<void>();

  constructor() {
    // A phone's way back closes what is open, not the page under it, where the browser lets it.
    const Watcher = (inject(DOCUMENT).defaultView as unknown as WithCloseWatcher | null)
      ?.CloseWatcher;
    if (!Watcher) return;
    effect((onCleanup) => {
      if (!this.open() || !this.phone()) return;
      const watcher = new Watcher();
      watcher.onclose = () => this.closed.emit();
      onCleanup(() => watcher.destroy());
    });
  }

  protected readonly foot = contentChild(PanelFoot);
  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly widths = WIDTHS;
}

export const PANEL = [Panel, PanelFoot] as const;
