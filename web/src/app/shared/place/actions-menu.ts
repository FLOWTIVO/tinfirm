import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideEllipsisVertical } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { mediaQuery, PHONE_SCREEN } from '../../core/media-query';
import { Panel } from './panel';

/** An action of a thing that is not its main one. */
export interface MenuAction {
  readonly id: string;
  readonly label: string;
  /** One the host provides. */
  readonly icon: string;
  /** What it does, where its name does not say it. */
  readonly note?: string;
  /** It takes something away: in red, after a line. */
  readonly danger?: boolean;
  readonly disabled?: boolean;
}

/**
 * The rare actions of a thing behind three dots (ADR-0146): a menu under the button, on a phone a
 * sheet from the bottom with rows of a thumb's height. Nothing where there are none. `picked` comes
 * once the menu has closed and given the focus back, so that what it opens can take it.
 */
@Component({
  selector: 'app-actions-menu',
  imports: [HlmButton, HlmDropdownMenuImports, HlmSpinner, NgIcon, Panel],
  providers: [provideIcons({ lucideEllipsisVertical })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (actions().length > 0) {
      @if (phone()) {
        <button
          hlmBtn
          variant="ghost"
          size="icon"
          type="button"
          class="shrink-0 text-xl"
          aria-haspopup="dialog"
          [attr.aria-label]="label()"
          [attr.data-testid]="testId()"
          (click)="open.set(true)"
        >
          @if (busy()) {
            <hlm-spinner aria-hidden="true" />
          } @else {
            <ng-icon name="lucideEllipsisVertical" aria-hidden="true" />
          }
        </button>
        <app-panel bare [open]="open()" [heading]="heading() || label()" (closed)="open.set(false)">
          <ul class="px-4 pb-4">
            @for (action of actions(); track action.id) {
              <li [class]="startsDanger($index) ? 'mt-1.5 border-t pt-1.5' : ''">
                <button
                  type="button"
                  class="focus-visible:ring-ring/50 flex min-h-12 w-full items-center gap-3.5 rounded-lg py-1.5 text-start outline-none focus-visible:ring-3 disabled:opacity-50"
                  [class.text-destructive]="action.danger"
                  [attr.data-testid]="action.id"
                  [disabled]="action.disabled"
                  (click)="pick(action.id)"
                >
                  <ng-icon
                    class="shrink-0 text-xl"
                    aria-hidden="true"
                    [class.text-muted-foreground]="!action.danger"
                    [name]="action.icon"
                  />
                  <span class="flex min-w-0 flex-col">
                    <span class="text-[0.9375rem] leading-5 font-semibold">{{ action.label }}</span>
                    @if (action.note) {
                      <span class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]">{{
                        action.note
                      }}</span>
                    }
                  </span>
                </button>
              </li>
            }
          </ul>
        </app-panel>
      } @else {
        <button
          hlmBtn
          variant="ghost"
          size="icon"
          type="button"
          class="shrink-0 text-xl"
          align="end"
          [attr.aria-label]="label()"
          [attr.data-testid]="testId()"
          [hlmDropdownMenuTrigger]="menu"
        >
          @if (busy()) {
            <hlm-spinner aria-hidden="true" />
          } @else {
            <ng-icon name="lucideEllipsisVertical" aria-hidden="true" />
          }
        </button>
        <ng-template #menu>
          <hlm-dropdown-menu class="w-64">
            @for (action of actions(); track action.id) {
              @if (startsDanger($index)) {
                <hlm-dropdown-menu-separator />
              }
              <button
                hlmDropdownMenuItem
                type="button"
                class="items-start text-start"
                [variant]="action.danger ? 'destructive' : 'default'"
                [attr.data-testid]="action.id"
                [disabled]="!!action.disabled"
                (triggered)="pick(action.id)"
              >
                <ng-icon class="mt-0.5" aria-hidden="true" [name]="action.icon" />
                <span class="flex min-w-0 flex-col">
                  {{ action.label }}
                  @if (action.note) {
                    <span class="text-muted-foreground text-xs text-pretty">{{ action.note }}</span>
                  }
                </span>
              </button>
            }
          </hlm-dropdown-menu>
        </ng-template>
      }
    }
  `,
})
export class ActionsMenu {
  readonly actions = input.required<readonly MenuAction[]>();
  readonly label = input('More actions');
  /** The title of a phone's sheet: what the actions are of. */
  readonly heading = input('');
  readonly busy = input(false);
  readonly testId = input('actions-menu');
  readonly picked = output<string>();

  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly open = signal(false);

  /** A line before the first of the actions that take something away, when others come before it. */
  protected startsDanger(index: number): boolean {
    const actions = this.actions();
    return index > 0 && !!actions[index].danger && !actions[index - 1].danger;
  }

  protected pick(id: string): void {
    this.open.set(false);
    setTimeout(() => this.picked.emit(id));
  }
}
