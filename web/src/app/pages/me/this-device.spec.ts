import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Session } from '../../core/session';
import { THEME_STORAGE_KEY } from '../../core/theme';
import { currentUser, fakeNotify, provideTestHttp, settle } from '../../testing/test-helpers';
import { ThisDevice } from './this-device';

describe('ThisDevice', () => {
  let http: HttpTestingController;

  async function render() {
    const { notify, provider } = fakeNotify();
    TestBed.configureTestingModule({
      imports: [ThisDevice],
      providers: [provideRouter([]), ...provideTestHttp(), provider],
    });
    TestBed.inject(Session).setUser(currentUser());
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(ThisDevice);
    await settle();
    http.expectOne('/api/system/info').flush({ version: '1.1.0' });
    await settle();
    return { el: fixture.nativeElement as HTMLElement, navigate, notify };
  }

  afterEach(() => {
    http.verify();
    localStorage.clear();
    document.documentElement.classList.remove('dark');
  });

  it('says which version runs, and keeps the theme of this browser', async () => {
    const { el } = await render();
    expect(el.textContent).toContain('Tinfirm 1.1.0');
    expect(el.querySelector<HTMLInputElement>('#theme-device')!.checked).toBe(true);
    el.querySelector<HTMLInputElement>('#theme-dark')!.click();
    await settle();
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    el.querySelector<HTMLInputElement>('#theme-device')!.click();
    await settle();
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it('logs out here even when the server cannot be told', async () => {
    const { el, navigate, notify } = await render();
    el.querySelector<HTMLButtonElement>('[data-testid=log-out]')!.click();
    await settle();
    http.expectOne('/api/auth/logout').flush(null, { status: 503, statusText: 'Down' });
    await settle();
    expect(notify.error).toHaveBeenCalledWith('Logged out on this device only', expect.anything());
    expect(navigate).toHaveBeenCalledWith(['/login']);
  });
});
