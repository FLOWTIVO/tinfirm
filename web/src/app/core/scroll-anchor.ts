import { computed, DestroyRef, inject, signal } from '@angular/core';

/**
 * Scrolling a thread inside its own scroller (DESIGN.md, The Thread; ADR-0145). Nothing but the
 * reader moves the thread while they read: it opens at its newest entry, follows its end only while
 * the reader is there, and lets go the moment they scroll up or unfold something. Adjustments that
 * keep something in place are instant jumps; a scroll that brings something into view is smooth
 * unless the reader prefers reduced motion.
 */

/** Distance from the end (px) that still counts as being at the end. */
const AT_END = 24;

/** Distance from the end (px) from which the way back to it is offered. */
const AWAY = 160;

export function prefersReducedMotion(doc: Document): boolean {
  return doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;
}

/**
 * What the thread keeps in place as it grows: the entry it opened at (`entry`), its end (`end`), or
 * nothing, once the reader scrolled on their own (`reader`).
 */
type Hold = 'entry' | 'end' | 'reader';

/** The scrolling of one thread; made in a component's constructor, which gives it its elements. */
export class ThreadScroll {
  private hold: Hold = 'end';
  private entry: Element | null = null;
  /** How far under the top the entry stays, for what it follows to show too. */
  private inset = 0;
  /** Where this last scrolled to, to tell the reader's scrolling from its own. */
  private own = -1;
  private readonly below = signal(0);

  /** The reader is far enough from the end to be offered the way back. */
  readonly away = computed(() => this.below() > AWAY);

  private readonly onScroll = () => {
    const box = this.scroller();
    if (!box) return;
    this.measure();
    if (Math.abs(box.scrollTop - this.own) <= 1) return;
    this.hold = this.below() <= AT_END ? 'end' : 'reader';
  };
  /** What the reader unfolds grows under their finger, not away from it. */
  private readonly onClick = (event: Event) => {
    if ((event.target as Element | null)?.closest?.('[aria-expanded], summary')) {
      this.hold = 'reader';
    }
  };
  private readonly observer =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.keep());
  private watched: HTMLElement | undefined;

  constructor(
    private readonly scroller: () => HTMLElement | undefined,
    /** What grows in it. */
    private readonly content: () => HTMLElement | undefined,
  ) {
    inject(DestroyRef).onDestroy(() => this.unwatch());
  }

  /** Watches the elements as they are now; after each render, since they come with the content. */
  watch(): void {
    const box = this.scroller();
    if (box === this.watched) return;
    this.unwatch();
    this.watched = box;
    if (!box) return;
    box.addEventListener('scroll', this.onScroll, { passive: true });
    box.addEventListener('click', this.onClick);
    this.observer?.observe(box);
    const content = this.content();
    if (content) this.observer?.observe(content);
  }

  /** Opens at an entry, its top `inset` px under the top; at the end when everything after fits. */
  openAt(entry: Element | null | undefined, inset: number): void {
    this.entry = entry ?? null;
    this.inset = inset;
    this.hold = entry ? 'entry' : 'end';
    this.keep();
  }

  /** The reader wrote, or went on from a card: the end stays in view from now on. */
  follow(): void {
    this.hold = 'end';
    this.keep();
  }

  /** Follows the end on, when the reader is at it now: before something there changes. */
  followIfAtEnd(): void {
    this.measure();
    if (this.below() <= AT_END) this.hold = 'end';
  }

  /** Brings the end into view, where the thread is followed again. */
  toEnd(): void {
    const box = this.scroller();
    box?.scrollTo?.({
      top: box.scrollHeight,
      behavior: prefersReducedMotion(box.ownerDocument) ? 'auto' : 'smooth',
    });
  }

  /** Brings an element in it into view, and the focus to it or to what to act on in it. */
  reveal(element: HTMLElement, focus = element): void {
    element.scrollIntoView?.({
      behavior: prefersReducedMotion(element.ownerDocument) ? 'auto' : 'smooth',
      block: 'center',
    });
    focus.focus({ preventScroll: true });
  }

  private keep(): void {
    const box = this.scroller();
    if (!box) return;
    if (this.hold === 'entry' && !this.entry?.isConnected) this.hold = 'reader';
    if (this.hold !== 'reader') {
      const end = box.scrollHeight - box.clientHeight;
      const top =
        this.hold === 'entry'
          ? this.entry!.getBoundingClientRect().top -
            box.getBoundingClientRect().top +
            box.scrollTop -
            this.inset
          : end;
      box.scrollTop = Math.max(0, Math.min(end, top));
      this.own = box.scrollTop;
    }
    this.measure();
  }

  private measure(): void {
    const box = this.scroller();
    if (box) this.below.set(box.scrollHeight - box.clientHeight - box.scrollTop);
  }

  private unwatch(): void {
    this.watched?.removeEventListener('scroll', this.onScroll);
    this.watched?.removeEventListener('click', this.onClick);
    this.observer?.disconnect();
    this.watched = undefined;
  }
}
