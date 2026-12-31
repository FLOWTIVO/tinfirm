import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { MyNotifications } from '../api/generated/models';
import { problem, provideTestHttp, settleUntil } from '../testing/test-helpers';
import { stubPush, type StubbedPush } from '../testing/stub-push';
import {
  browserLabel,
  BrowserPush,
  endpointHash,
  PushNotAllowed,
  PushUnavailable,
} from './browser-push';

const DEVICES = '/api/companies/c1/me/notifications/devices';
const KEY = 'BAECAw';
const KEPT = 'tinfirm.push.c1';

function settings(hashes: string[]): MyNotifications {
  return {
    email: { offered: false, enabled: true, address: 'me@example.com' },
    push: {
      offered: true,
      publicKey: KEY,
      devices: hashes.map((endpointHash, i) => ({
        id: `d${i + 1}`,
        endpointHash,
        label: 'Chrome on Linux',
        createdAt: '2026-12-29T10:00:00Z',
      })),
    },
    slack: { offered: false, enabled: true, linked: false },
    teams: { offered: false, enabled: true, linked: false },
    telegram: { offered: false, connected: false },
  };
}

describe('BrowserPush (ADR-0133)', () => {
  let push: BrowserPush;
  let http: HttpTestingController;
  let browser: StubbedPush;

  beforeEach(() => {
    localStorage.clear();
    browser = stubPush();
    TestBed.configureTestingModule({ providers: provideTestHttp() });
    push = TestBed.inject(BrowserPush);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  /** The next request that matches, once the promise chain before it has run. */
  async function request(method: string, url: string): Promise<TestRequest> {
    let found: TestRequest[] = [];
    await settleUntil(() => (found = http.match({ method, url })).length > 0, `${method} ${url}`);
    return found[0]!;
  }

  async function switchOn(userId = 'u-me'): Promise<void> {
    const done = push.switchOn('c1', userId, KEY);
    (await request('PUT', DEVICES)).flush(settings([await endpointHash(browser.endpoint())]));
    await done;
  }

  it('says what the browser can do', () => {
    expect(push.support()).toBe('ready');
    browser.permission = 'denied';
    expect(push.support()).toBe('blocked');
    vi.stubGlobal('isSecureContext', false);
    expect(push.support()).toBe('insecure');
  });

  it('sends an iPhone’s Safari to the Home Screen, and calls an old browser unsupported', () => {
    browser.without('PushManager');
    expect(push.support()).toBe('unsupported');
    browser.userAgent =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
    expect(push.support()).toBe('home-screen');
  });

  it('subscribes under the company’s own scope and key, and tells the server', async () => {
    const done = push.switchOn('c1', 'u-me', KEY);
    const put = await request('PUT', DEVICES);
    expect(put.request.body).toEqual({
      endpoint: browser.endpoint(),
      p256dh: 'cDI1NmRo',
      auth: 'YXV0aA',
      label: 'Chrome on Linux',
    });
    const hash = await endpointHash(browser.endpoint());
    put.flush(settings(['other', hash]));
    expect((await done).push.devices).toHaveLength(2);

    expect(browser.register).toHaveBeenCalledWith('/push-worker.js', { scope: '/c/c1/' });
    expect(browser.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: new Uint8Array([4, 1, 2, 3]),
    });
    expect(await push.here('c1')).toBe(hash);
    expect(await push.here('c2')).toBeNull();
  });

  it('replaces a subscription made with another key, and keeps one made with this', async () => {
    await switchOn();
    const first = browser.endpoint();
    await switchOn();
    expect(browser.endpoint()).toBe(first);

    const done = push.switchOn('c1', 'u-me', 'BAECBA');
    const put = await request('PUT', DEVICES);
    expect(put.request.body.endpoint).not.toBe(first);
    put.flush(settings([]));
    await done;
  });

  it('subscribes nobody who does not allow it, or whose browser refuses', async () => {
    browser.answer = 'denied';
    await expect(push.switchOn('c1', 'u-me', KEY)).rejects.toBeInstanceOf(PushNotAllowed);
    browser.answer = 'granted';
    browser.subscribe.mockRejectedValueOnce(new DOMException('push service error', 'AbortError'));
    await expect(push.switchOn('c1', 'u-me', KEY)).rejects.toBeInstanceOf(PushUnavailable);
    expect(localStorage.getItem(KEPT)).toBeNull();
  });

  it('tells the server a subscription the browser replaced, for the same person only', async () => {
    await switchOn();
    await push.renew('c1', 'u-me');
    http.expectNone(DEVICES);

    browser.replace();
    await push.renew('c1', 'u-other');
    await push.renew('c2', 'u-me');
    http.expectNone(DEVICES);

    const renewed = push.renew('c1', 'u-me');
    const put = await request('PUT', DEVICES);
    expect(put.request.body.endpoint).toBe(browser.endpoint());
    put.flush(problem(409, 'NOTIFICATION_CHANNEL_OFF'), { status: 409, statusText: 'Conflict' });
    await renewed;
  });

  it('never asks for the permission by itself', async () => {
    await switchOn();
    browser.replace();
    browser.permission = 'default';
    browser.requestPermission.mockClear();
    await push.renew('c1', 'u-me');
    expect(browser.requestPermission).not.toHaveBeenCalled();
  });

  it('ends the subscription here and at the server on sign-out, whatever the server says', async () => {
    await switchOn();
    const done = push.signOut();
    (await request('DELETE', `${DEVICES}/d1`)).flush(null, {
      status: 503,
      statusText: 'Unavailable',
    });
    await done;
    expect(await push.here('c1')).toBeNull();
    expect(localStorage.getItem(KEPT)).toBeNull();

    // Nothing is left to end.
    await push.signOut();
  });

  it('ends it at the server on sign-out though the browser would not, and here the next time', async () => {
    await switchOn();
    browser.unsubscribe.mockRejectedValueOnce(new Error('The push service is away.'));
    const done = push.signOut();
    (await request('DELETE', `${DEVICES}/d1`)).flush(null);
    await done;
    expect(await push.here('c1')).not.toBeNull();

    const again = push.signOut();
    (await request('DELETE', `${DEVICES}/d1`)).flush(problem(404), {
      status: 404,
      statusText: 'Not Found',
    });
    await again;
    expect(await push.here('c1')).toBeNull();
    expect(localStorage.getItem(KEPT)).toBeNull();
  });

  it('ends the subscription on sign-out in a browser that keeps nothing', async () => {
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage is off.', 'QuotaExceededError');
    });
    await switchOn();
    full.mockRestore();
    expect(localStorage.getItem(KEPT)).toBeNull();
    expect(await push.here('c1')).not.toBeNull();
    // The server's half it cannot name: the push service answers its next message that the browser is gone.
    await push.signOut();
    expect(await push.here('c1')).toBeNull();
  });

  it.each([
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0',
      0,
      'Firefox on Windows',
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
      0,
      'Edge on Windows',
    ],
    [
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
      5,
      'Chrome on Android',
    ],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
      0,
      'Safari on Mac',
    ],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
      5,
      'Safari on iPad',
    ],
    ['curl/8.17', 0, 'A browser'],
  ])('names the browser of %s with %i touch points', (userAgent, touchPoints, label) => {
    expect(browserLabel(userAgent, touchPoints)).toBe(label);
  });
});
