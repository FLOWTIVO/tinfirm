import {
  ChangeDetectionStrategy,
  Component,
  computed,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideSearch } from '@ng-icons/lucide';
import { HlmInput } from '@spartan-ng/helm/input';
import { happeningsFor } from './audit-filters';

/**
 * The search of the audit log: one types what happened, in words or as the code it is recorded
 * under, and picks it in the list under the field (the WAI-ARIA combobox: the arrows move in the
 * list, Enter picks, Escape closes it). What is picked becomes a filter and leaves the field.
 */
@Component({
  selector: 'app-audit-search',
  imports: [HlmInput, NgIcon],
  providers: [provideIcons({ lucideSearch })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative block min-w-0' },
  template: `
    <ng-icon
      name="lucideSearch"
      class="text-muted-foreground pointer-events-none absolute start-3.5 top-1/2 z-1 -translate-y-1/2"
      aria-hidden="true"
    />
    <input
      hlmInput
      id="audit-search"
      type="search"
      role="combobox"
      class="bg-card w-full rounded-full ps-9.5"
      autocomplete="off"
      spellcheck="false"
      placeholder="Search what happened"
      aria-label="Search what happened"
      aria-autocomplete="list"
      aria-controls="audit-search-list"
      data-testid="audit-search"
      [attr.aria-expanded]="open()"
      [attr.aria-activedescendant]="open() && found().length ? 'audit-happening-' + at() : null"
      [value]="text()"
      (input)="type($any($event.target).value)"
      (focus)="open.set(true)"
      (click)="open.set(true)"
      (blur)="open.set(false)"
      (keydown)="onKey($event)"
    />
    <div
      class="bg-popover text-popover-foreground absolute inset-x-0 top-full z-20 mt-1.5 max-h-[min(22rem,50dvh)] min-w-72 overflow-y-auto overscroll-contain rounded-[14px] border p-1.5 shadow-lg"
      [hidden]="!open()"
    >
      <ul id="audit-search-list" role="listbox" aria-label="What happened">
        @for (happening of found(); track happening.value; let i = $index) {
          <!-- The keys are the field's: the focus stays there. -->
          <!-- eslint-disable-next-line @angular-eslint/template/click-events-have-key-events, @angular-eslint/template/interactive-supports-focus -->
          <li
            role="option"
            class="hover:bg-accent flex min-h-11 cursor-pointer items-center gap-3 rounded-[9px] px-2.5 py-1.5 text-sm md:min-h-9"
            data-testid="audit-happening"
            [id]="'audit-happening-' + i"
            [class.bg-accent]="i === at()"
            [attr.aria-selected]="i === at()"
            (mousedown)="$event.preventDefault()"
            (click)="pick(happening.value)"
          >
            <span class="min-w-0 flex-1">{{ happening.label }}</span>
            <span class="text-muted-foreground shrink-0 font-mono text-xs max-md:hidden">{{
              happening.value
            }}</span>
          </li>
        }
      </ul>
      @if (found().length === 0) {
        <p class="text-muted-foreground px-2.5 py-2 text-sm" role="status">
          Nothing is recorded under these words. Try “tools” or “members”.
        </p>
      }
    </div>
  `,
})
export class AuditSearch {
  /** The code of what was picked, or the beginning of several, with its dot. */
  readonly picked = output<string>();

  protected readonly text = signal('');
  protected readonly open = signal(false);
  protected readonly found = computed(() => happeningsFor(this.text()));
  /** The one the keys stand on: the first again once the list changes. */
  protected readonly at = linkedSignal({ source: this.found, computation: () => 0 });

  protected type(text: string): void {
    this.text.set(text);
    this.open.set(true);
  }

  protected pick(value: string): void {
    this.text.set('');
    this.open.set(false);
    this.picked.emit(value);
  }

  protected onKey(event: KeyboardEvent): void {
    const count = this.found().length;
    if (event.key === 'Escape') {
      if (!this.open()) return;
      this.open.set(false);
    } else if (event.key === 'Enter') {
      const happening = this.open() ? this.found()[this.at()] : undefined;
      if (happening) this.pick(happening.value);
      else this.open.set(true);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!this.open()) this.open.set(true);
      else if (count) {
        this.at.update((i) => (i + (event.key === 'ArrowDown' ? 1 : -1) + count) % count);
        document.getElementById(`audit-happening-${this.at()}`)?.scrollIntoView?.({
          block: 'nearest',
        });
      }
    } else {
      return;
    }
    event.preventDefault();
  }
}
