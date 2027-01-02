import {
  ChangeDetectionStrategy,
  Component,
  computed,
  contentChild,
  Directive,
  input,
  model,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { type Params, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowLeft, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { tabKeyTarget } from '../../core/tab-keys';

/** A part of one thing: a tab under its name. */
export interface ThingTab {
  readonly id: string;
  readonly label: string;
  /** Shown from one up: a part with nothing in it has no number, as everywhere in the app. */
  readonly count?: number | string;
  /** Something in it needs the reader. */
  readonly needs?: boolean;
}

/** Marks the facts at the side of an `app-thing-page`, from `lg`. */
// A slot's name, as an attribute.
// eslint-disable-next-line @angular-eslint/directive-selector
@Directive({ selector: '[thingAside]' })
export class ThingAside {}

/** Marks what stays at the foot of an `app-thing-page`: its one main action, perhaps one before it. */
// eslint-disable-next-line @angular-eslint/directive-selector
@Directive({ selector: '[thingFoot]' })
export class ThingFoot {}

/**
 * One thing, opened from a list (ADR-0146), a screen of its own: one row with the way back (beside
 * the list, the way to close it), its tile (`thingLead`), its name, its state (`thingState`) and
 * its actions (`thingActions`: on a phone at most an icon and the menu of the rare ones); its parts
 * as tabs; what scrolls; facts at the side from `lg` (`thingAside`); and at a phone's thumb the
 * main action (`thingFoot`). Its route says `data: { screen: 'page' }`, which covers the bottom bar.
 *
 * With tabs, the page shows the part `tab` names; the tabs are of one tab list, and the scrolling
 * part is its panel.
 */
@Component({
  selector: 'app-thing-page',
  imports: [HlmButton, NgIcon, NgTemplateOutlet, RouterLink],
  providers: [provideIcons({ lucideArrowLeft, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'bg-card @container flex min-h-0 min-w-0 flex-1 flex-col overflow-clip md:m-3 md:rounded-[20px] md:border',
    '[class.md:ms-0]': 'beside()',
  },
  template: `
    <ng-template #way>
      <a
        hlmBtn
        variant="ghost"
        size="icon"
        class="shrink-0 text-xl"
        data-testid="page-back"
        [attr.aria-label]="closes() ? 'Close' : 'Back to ' + backLabel()"
        [title]="closes() ? 'Close' : backLabel()"
        [queryParams]="keepQuery() ? backQuery() : null"
        [queryParamsHandling]="keepQuery() ? 'merge' : null"
        [routerLink]="back()"
      >
        <ng-icon aria-hidden="true" [name]="closes() ? 'lucideX' : 'lucideArrowLeft'" />
      </a>
    </ng-template>
    <header
      class="flex min-h-15 shrink-0 items-center gap-2 px-1 md:min-h-16 md:px-2.5"
      [class.border-b]="tabs().length === 0"
    >
      @if (returns()) {
        <ng-container [ngTemplateOutlet]="way" />
      }
      <span class="empty:hidden max-md:hidden" [class.ps-2.5]="!returns()"
        ><ng-content select="[thingLead]"
      /></span>
      <div class="min-w-0 flex-1" [class.ps-2.5]="!returns()">
        <h1
          class="truncate text-base leading-[1.375rem] font-bold tracking-tight lg:text-[1.0625rem]"
          data-testid="page-title"
          [title]="heading()"
        >
          {{ heading() }}
        </h1>
        <p
          class="text-muted-foreground flex min-w-0 items-center gap-1.5 text-[0.8125rem] leading-[1.125rem] whitespace-nowrap empty:hidden"
        >
          <ng-content select="[thingState]" />
        </p>
      </div>
      <div class="flex shrink-0 items-center gap-1 empty:hidden md:gap-2">
        <ng-content select="[thingActions]" />
      </div>
      @if (closes()) {
        <ng-container [ngTemplateOutlet]="way" />
      }
    </header>
    @if (tabs().length > 0) {
      <div
        class="flex shrink-0 overflow-x-auto border-b max-md:px-2 md:gap-5.5 md:px-5"
        role="tablist"
        data-testid="page-tabs"
        [attr.aria-label]="'Parts of ' + heading()"
      >
        @for (t of tabs(); track t.id) {
          <button
            type="button"
            role="tab"
            class="text-muted-foreground hover:text-foreground aria-selected:text-foreground aria-selected:border-primary focus-visible:ring-ring/50 inline-flex h-11 items-center justify-center gap-1.5 border-b-2 border-transparent text-sm font-semibold whitespace-nowrap outline-none focus-visible:ring-3 focus-visible:ring-inset max-md:flex-auto max-md:px-1.5 md:h-10"
            aria-controls="page-part"
            [id]="'page-tab-' + t.id"
            [attr.aria-selected]="tab() === t.id"
            [attr.data-testid]="'tab-' + t.id"
            [tabIndex]="tab() === t.id ? 0 : -1"
            (click)="tab.set(t.id)"
            (keydown)="onKeys($event)"
          >
            {{ t.label }}
            @if (t.count) {
              <span
                class="font-mono text-xs font-medium tabular-nums"
                [class.text-human]="t.needs"
                >{{ t.count }}</span
              >
            }
          </button>
        }
      </div>
    }
    <div
      class="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]"
      [class.lg:grid-cols-[minmax(0,1fr)_18.5rem]]="!!aside()"
    >
      <div
        id="page-part"
        class="focus-visible:ring-ring/50 relative min-h-0 min-w-0 overflow-y-auto overscroll-contain outline-none focus-visible:ring-3 focus-visible:ring-inset"
        data-testid="page-body"
        [attr.role]="tabs().length > 0 ? 'tabpanel' : null"
        [attr.aria-labelledby]="tabs().length > 0 ? 'page-tab-' + tab() : null"
      >
        <ng-content />
      </div>
      <!-- On a phone the page shows its facts itself, where the reader looks for them. -->
      <aside
        class="@container hidden min-h-0 overflow-y-auto border-s empty:hidden! lg:block"
        aria-label="Facts"
      >
        <ng-content select="[thingAside]" />
      </aside>
    </div>
    @if (foot()) {
      <div
        class="flex shrink-0 items-center gap-2.5 border-t px-4 pt-2.5 pb-4 md:justify-end md:px-5 md:py-3"
        data-testid="page-foot"
      >
        <ng-content select="[thingFoot]" />
      </div>
    }
  `,
})
export class ThingPage {
  readonly heading = input.required<string>();
  /** The link of the way back. */
  readonly back = input.required<readonly unknown[]>();
  /** Where it leads, in words: "Back to systems". */
  readonly backLabel = input.required<string>();
  /** The way back keeps the query, such as the list's filters, but for `backQuery`. */
  readonly keepQuery = input(true);
  /** What the way back changes of the query it keeps: what belongs to this page alone goes. */
  readonly backQuery = input<Params>({ tab: null });
  /** The list stands beside it. */
  readonly beside = input(false);
  /**
   * How it goes away while the list stands beside it: it closes; it stays, where one page of the
   * list is always open (`none`); or it leads `back` to the page that it is a part of.
   */
  readonly leaves = input<'close' | 'none' | 'back'>('close');
  readonly tabs = input<readonly ThingTab[]>([]);
  readonly tab = model('');

  protected readonly aside = contentChild(ThingAside);
  protected readonly foot = contentChild(ThingFoot);
  /** A way back before its name, or a way to close it after its actions. */
  protected readonly returns = computed(() => !this.beside() || this.leaves() === 'back');
  protected readonly closes = computed(() => this.beside() && this.leaves() === 'close');
  private readonly ids = computed(() => this.tabs().map((t) => t.id));

  protected onKeys(event: KeyboardEvent): void {
    const to = tabKeyTarget(event.key, this.ids(), this.tab());
    if (!to) return;
    event.preventDefault();
    this.tab.set(to);
    document.getElementById(`page-tab-${to}`)?.focus();
  }
}

export const THING = [ThingPage, ThingAside, ThingFoot] as const;
