import { computed, signal, type WritableSignal } from '@angular/core';
import { mediaQuery, WIDE_SCREEN } from '../core/media-query';
import { tabKeyTarget } from '../core/tab-keys';

/** A section of an editor that shows one at a time: its tab, and the line under its heading. */
export interface Section<T extends string> {
  readonly id: T;
  readonly label: string;
  readonly lede: string;
}

/**
 * The walk through an editor's sections (plan §4.3): which one is open, Back and Next, the arrow
 * keys along the tabs, and on a phone the list of sections as a screen of its own. The template
 * gives a tab the id `section-tab-{id}` and a section's heading `{id}-title`, which take the
 * focus. Made in an injection context.
 */
export class SectionNav<T extends string> {
  /** Whether the tabs and the open section stand side by side, rather than one screen each. */
  readonly wide = mediaQuery(WIDE_SCREEN, true);

  /** The section before the open one, and the one after it. */
  readonly previous = computed(() => this.beside(-1));
  readonly next = computed(() => this.beside(1));

  /**
   * `section`: the open section. `onSection`: on a phone, whether it shows, rather than the list of
   * sections.
   */
  constructor(
    readonly sections: readonly Section<T>[],
    readonly section: WritableSignal<T>,
    readonly onSection: WritableSignal<boolean> = signal(false),
  ) {}

  /**
   * Opens a section; on a phone, on its own screen. There the tabs hide as it opens, so the focus
   * goes to its heading rather than staying on a hidden tab; beside the tabs it stays on the tab.
   */
  open(id: T, focusHeading = !this.wide()): void {
    this.section.set(id);
    this.onSection.set(true);
    if (focusHeading) setTimeout(() => document.getElementById(`${id}-title`)?.focus());
  }

  /** Back and Next: opens the section and brings its heading to the reader. */
  step(id: T): void {
    this.open(id, true);
  }

  /** On a phone: back to the list of sections, at the open one's tab. */
  showList(): void {
    this.onSection.set(false);
    setTimeout(() => this.focusTab());
  }

  /** The arrow keys, Home and End move along the tabs, opening each. */
  onKeys(event: KeyboardEvent): void {
    const ids = this.sections.map((s) => s.id);
    const to = tabKeyTarget(event.key, ids, this.section());
    if (!to) return;
    event.preventDefault();
    this.section.set(to);
    this.focusTab();
  }

  private beside(step: number): Section<T> | null {
    return this.sections[this.sections.findIndex((s) => s.id === this.section()) + step] ?? null;
  }

  private focusTab(): void {
    document.getElementById(`section-tab-${this.section()}`)?.focus();
  }
}
