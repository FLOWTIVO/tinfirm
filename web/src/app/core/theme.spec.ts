import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { THEME_STORAGE_KEY, ThemeService } from './theme';

describe('ThemeService', () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');
    vi.restoreAllMocks();
  });

  it('applies the stored theme, and keeps what the user picks', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    const bar = document.head.appendChild(document.createElement('meta'));
    bar.name = 'theme-color';
    const theme = TestBed.inject(ThemeService);
    TestBed.tick();
    const html = TestBed.inject(DOCUMENT).documentElement;
    expect(theme.isDark()).toBe(true);
    expect(html.classList.contains('dark')).toBe(true);
    const dark = bar.content;
    expect(dark).toMatch(/^#/);

    theme.set('light');
    TestBed.tick();
    expect(html.classList.contains('dark')).toBe(false);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    // The browser's bar, or the phone's above the installed app, goes with it.
    expect(bar.content).not.toBe(dark);
    bar.remove();

    // Back to what the device says: nothing is kept.
    theme.set(null);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(theme.preference()).toBeNull();
  });

  it('keeps working when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const theme = TestBed.inject(ThemeService);
    expect(() => theme.set('dark')).not.toThrow();
    expect(theme.theme()).toBe('dark');
  });
});
