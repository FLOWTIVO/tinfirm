import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  effect,
  type ElementRef,
  input,
  model,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideSearch, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';

/**
 * The field that finds a row of a page (the `pageBar` of `app-place-page`). In a narrow list a
 * magnifier opens it (`app-find-button`, in `pageActions`), so that it takes no room until then;
 * `shown` where the bar holds nothing else.
 */
@Component({
  selector: 'app-find',
  imports: [HlmInput, NgIcon],
  providers: [provideIcons({ lucideSearch })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'relative min-w-0 @2xl:ms-auto @2xl:block @2xl:w-64',
    '[class]': "shown() || open() || q() ? 'w-full' : 'hidden'",
  },
  template: `
    <ng-icon
      name="lucideSearch"
      class="text-faint pointer-events-none absolute start-3 top-1/2 -translate-y-1/2"
      aria-hidden="true"
    />
    <input
      #field
      hlmInput
      class="w-full ps-9"
      type="search"
      autocomplete="off"
      data-testid="find"
      [attr.aria-label]="label()"
      [placeholder]="label()"
      [value]="q()"
      (input)="q.set($any($event.target).value)"
    />
  `,
})
export class Find {
  /** What it finds: "Find an agent". */
  readonly label = input.required<string>();
  readonly open = input(false);
  /** It shows in a narrow list too. */
  readonly shown = input(false);
  readonly q = model('');

  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  constructor() {
    effect(() => {
      if (this.open()) setTimeout(() => this.field().nativeElement.focus());
    });
  }
}

/** The magnifier that opens an `app-find` in a narrow list; closing it empties the field. */
@Component({
  selector: 'app-find-button',
  imports: [HlmButton, NgIcon],
  providers: [provideIcons({ lucideSearch, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    <button
      hlmBtn
      size="icon"
      type="button"
      class="shrink-0 max-md:text-xl @2xl:hidden"
      data-testid="open-find"
      [variant]="outlined() ? 'outline' : 'ghost'"
      [attr.aria-label]="open() ? 'Close the search' : label()"
      [attr.aria-expanded]="open()"
      (click)="toggle()"
    >
      <ng-icon aria-hidden="true" [name]="open() ? 'lucideX' : 'lucideSearch'" />
    </button>
  `,
})
export class FindButton {
  readonly label = input.required<string>();
  readonly outlined = input(false, { transform: booleanAttribute });
  readonly open = model(false);
  readonly q = model('');

  protected toggle(): void {
    if (this.open()) this.q.set('');
    this.open.update((open) => !open);
  }
}

export const FIND = [Find, FindButton] as const;
