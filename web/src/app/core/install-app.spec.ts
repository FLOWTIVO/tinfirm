import { TestBed } from '@angular/core/testing';
import manifest from '../../../public/manifest.json';
import { InstallApp } from './install-app';

/** Chrome's offer to install, as the page receives it. */
function offer(outcome: 'accepted' | 'dismissed') {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  return Object.assign(event, {
    prompt: vi.fn(() => Promise.resolve()),
    userChoice: Promise.resolve({ outcome }),
  });
}

describe('InstallApp', () => {
  afterEach(() => Reflect.deleteProperty(navigator, 'standalone'));

  it.each(['accepted', 'dismissed'] as const)(
    'keeps the browser’s offer for the button, good for one question (%s)',
    async (outcome) => {
      const app = TestBed.inject(InstallApp);
      expect(app.way()).toBeNull();
      const event = offer(outcome);
      window.dispatchEvent(event);
      // The browser shows no bar of its own.
      expect(event.defaultPrevented).toBe(true);
      expect(app.way()).toBe('button');
      await app.install();
      expect(event.prompt).toHaveBeenCalledOnce();
      expect(app.way()).toBeNull();
      await app.install();
      expect(event.prompt).toHaveBeenCalledOnce();
    },
  );

  it('offers nothing more once it was installed another way', () => {
    const app = TestBed.inject(InstallApp);
    window.dispatchEvent(offer('accepted'));
    window.dispatchEvent(new Event('appinstalled'));
    expect(app.way()).toBeNull();
  });

  it.each([
    [false, 'share'],
    [true, null],
  ])('on an iPhone, standalone %s: %s', (standalone, way) => {
    Object.defineProperty(navigator, 'standalone', { value: standalone, configurable: true });
    expect(TestBed.inject(InstallApp).way()).toBe(way);
  });
});

describe('The web manifest', () => {
  it('names what an install needs, and no colour for the strip behind a phone’s gesture bar', () => {
    expect(manifest).toMatchObject({ name: 'Tinfirm', start_url: '/', display: 'standalone' });
    expect(manifest.icons.map((icon) => icon.sizes)).toEqual(
      expect.arrayContaining(['192x192', '512x512']),
    );
    // Chrome would paint that one colour there in both themes; the page cannot change it.
    expect(manifest).not.toHaveProperty('theme_color');
  });
});
