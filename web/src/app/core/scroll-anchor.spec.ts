import { TestBed } from '@angular/core/testing';
import { prefersReducedMotion, ThreadScroll } from './scroll-anchor';

/** What a ResizeObserver would report: the thread grew. */
const grown: (() => void)[] = [];

/**
 * A scroller 600 px high with a thread `height` px tall, whose entry `at` px down it is what the
 * page opens at. The elements are real; only what a browser would lay out is set by hand.
 */
function aThread(height: number, at = 0) {
  const box = document.createElement('div');
  const content = box.appendChild(document.createElement('div'));
  const entry = content.appendChild(document.createElement('article'));
  document.body.append(box);
  const size = { height, at };
  let top = 0;
  Object.defineProperties(box, {
    clientHeight: { value: 600 },
    scrollHeight: { get: () => size.height },
    scrollTop: { get: () => top, set: (value: number) => (top = value) },
  });
  entry.getBoundingClientRect = () => ({ top: size.at - top }) as DOMRect;
  box.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
  box.scrollTo = vi.fn() as unknown as typeof box.scrollTo;
  const scroll = TestBed.runInInjectionContext(
    () =>
      new ThreadScroll(
        () => box,
        () => content,
      ),
  );
  scroll.watch();
  return {
    box,
    content,
    entry,
    scroll,
    grow(to: number) {
      size.height = to;
      grown.forEach((report) => report());
    },
    /** The reader scrolls by hand. */
    read(to: number) {
      top = to;
      box.dispatchEvent(new Event('scroll'));
    },
  };
}

describe('ThreadScroll', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly report: () => void) {}
        observe() {
          this.disconnect();
          grown.push(this.report);
        }
        disconnect() {
          const at = grown.indexOf(this.report);
          if (at >= 0) grown.splice(at, 1);
        }
      },
    );
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('opens at the newest entry, and keeps it there while what is above it loads', () => {
    const thread = aThread(3000, 1800);
    thread.scroll.openAt(thread.entry, 16);
    expect(thread.box.scrollTop).toBe(1784);
    expect(thread.scroll.away()).toBe(true);
    thread.grow(3400);
    expect(thread.box.scrollTop).toBe(1784);
  });

  it('opens at the end when everything after the entry fits', () => {
    const thread = aThread(2000, 1800);
    thread.scroll.openAt(thread.entry, 16);
    expect(thread.box.scrollTop).toBe(1400);
    expect(thread.scroll.away()).toBe(false);
  });

  it('keeps the start of an entry that fitted in view, however much comes after it', () => {
    const thread = aThread(2000, 1800);
    thread.scroll.openAt(thread.entry, 16);
    // At the end while the entry's start stays in view ...
    thread.grow(2200);
    expect(thread.box.scrollTop).toBe(1600);
    // ... and no further: what the reader began to read is not pushed out.
    thread.grow(3400);
    expect(thread.box.scrollTop).toBe(1784);
    expect(thread.scroll.away()).toBe(true);
  });

  it('follows the end as the thread grows, until the reader scrolls up', () => {
    const thread = aThread(1000);
    thread.scroll.openAt(null, 0);
    thread.grow(1500);
    expect(thread.box.scrollTop).toBe(900);

    // A little above the end is enough: nothing pulls the reader back down.
    thread.read(800);
    thread.grow(2000);
    expect(thread.box.scrollTop).toBe(800);
    expect(thread.scroll.away()).toBe(true);

    // Back at the end, it follows again.
    thread.read(1400);
    expect(thread.scroll.away()).toBe(false);
    thread.grow(2300);
    expect(thread.box.scrollTop).toBe(1700);
  });

  it('lets go when the reader unfolds something, so it grows under their finger', () => {
    const thread = aThread(1000);
    thread.scroll.openAt(null, 0);
    const fold = document.createElement('button');
    fold.setAttribute('aria-expanded', 'false');
    thread.content.append(fold);
    fold.click();
    thread.grow(1900);
    expect(thread.box.scrollTop).toBe(400);
    // They write: their message, and the work after it, come into view.
    thread.scroll.follow();
    expect(thread.box.scrollTop).toBe(1300);
  });

  it('follows on after a change at the end only for a reader who is there', () => {
    const thread = aThread(1600);
    thread.scroll.openAt(null, 0);
    thread.read(300);
    thread.scroll.followIfAtEnd();
    thread.grow(1800);
    expect(thread.box.scrollTop).toBe(300);

    const fold = thread.content.appendChild(document.createElement('summary'));
    thread.read(1200);
    fold.click();
    thread.scroll.followIfAtEnd();
    thread.grow(2000);
    expect(thread.box.scrollTop).toBe(1400);
  });

  it('goes back to the end smoothly, at once when motion is reduced', () => {
    const thread = aThread(3000);
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    thread.scroll.toEnd();
    expect(thread.box.scrollTo).toHaveBeenLastCalledWith({ top: 3000, behavior: 'smooth' });
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    expect(prefersReducedMotion(document)).toBe(true);
    thread.scroll.toEnd();
    expect(thread.box.scrollTo).toHaveBeenLastCalledWith({ top: 3000, behavior: 'auto' });
  });

  it('brings a card into view and the focus to what to act on in it', () => {
    const thread = aThread(3000);
    const card = thread.content.appendChild(document.createElement('div'));
    const button = card.appendChild(document.createElement('button'));
    card.scrollIntoView = vi.fn();
    thread.scroll.reveal(card, button);
    expect(card.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'center' }));
    expect(document.activeElement).toBe(button);
  });

  it('stops watching with its component', () => {
    const thread = aThread(1000);
    expect(grown).toHaveLength(1);
    TestBed.resetTestingModule();
    expect(grown).toHaveLength(0);
    thread.scroll.openAt(null, 0);
    expect(thread.box.scrollTop).toBe(400);
  });
});
