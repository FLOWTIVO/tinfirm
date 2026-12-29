import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { MyNotifications, PushDevice, Role } from '../../../api/generated/models';
import {
  BrowserPush,
  PushNotAllowed,
  type PushSupport,
  PushUnavailable,
} from '../../../core/browser-push';
import { Session } from '../../../core/session';
import {
  currentUser,
  fakeCurrentCompany,
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { NotificationsPage } from './notifications-page';

const MINE = '/api/companies/c1/me/notifications';
const AT = '2026-12-29T10:00:00Z';

const device = (id: string, label = 'Chrome on Linux'): PushDevice => ({
  id,
  label,
  endpointHash: `hash-${id}`,
  createdAt: AT,
});

function mine(overrides: Partial<MyNotifications> = {}): MyNotifications {
  return {
    email: { offered: true, enabled: true, address: 'me@example.com' },
    push: { offered: true, publicKey: 'BAECAw', devices: [] },
    slack: { offered: true, enabled: true, linked: true, chat: 'Acme Slack', account: 'Me' },
    teams: { offered: true, enabled: true, linked: false },
    telegram: { offered: true, connected: false, botUsername: 'acme_bot' },
    ...overrides,
  };
}

describe('NotificationsPage (ADR-0133)', () => {
  let fixture: ComponentFixture<NotificationsPage>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  let push: {
    support: ReturnType<typeof vi.fn>;
    here: ReturnType<typeof vi.fn>;
    switchOn: ReturnType<typeof vi.fn>;
    switchOff: ReturnType<typeof vi.fn>;
  };

  async function open(
    settings: MyNotifications,
    options: { role?: Role; support?: PushSupport; here?: string | null } = {},
  ) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    push = {
      support: vi.fn(() => options.support ?? 'ready'),
      here: vi.fn(async () => options.here ?? null),
      switchOn: vi.fn(),
      switchOff: vi.fn(async () => undefined),
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany(options.role ?? 'MEMBER').provider,
        notifier.provider,
        { provide: BrowserPush, useValue: push },
      ],
    });
    TestBed.inject(Session).setUser(currentUser());
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(NotificationsPage);
    el = fixture.nativeElement;
    await settle();
    http.expectOne(MINE).flush(settings);
    await settle();
  }

  const q = <E extends HTMLElement = HTMLElement>(id: string) =>
    el.querySelector<E>(`[data-testid=${id}]`);
  const toggle = (id: string) => el.querySelector<HTMLButtonElement>(`#${id}`)!;
  const isOn = (id: string) => toggle(id).getAttribute('aria-checked');

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
  });

  it('names the channels the company has not on, with the way there for an admin', async () => {
    await open(
      mine({
        email: { offered: false, enabled: true, address: 'me@example.com' },
        push: { offered: false, devices: [] },
        slack: { offered: false, enabled: true, linked: false },
        teams: { offered: false, enabled: true, linked: false },
        telegram: { offered: false, connected: false },
      }),
      { role: 'ADMIN' },
    );
    expect(words(q('my-notifications'))).toContain('Inbox Every message, for 30 days.');
    expect(words(q('channels-off'))).toBe(
      'Your company has not switched on email, push notifications, Slack, Teams and Telegram. Choose the company’s channels',
    );
    expect(q('channels-off')!.querySelector('a')!.getAttribute('href')).toBe(
      '/c/c1/settings/notifications',
    );
    expect(toggle('notify-email')).toBeNull();
    expect(toggle('notify-slack')).toBeNull();
    expect(q('telegram-connect')).toBeNull();
  });

  it('sends to the linked chat user, and shows how to link one', async () => {
    await open(mine());
    expect(words(q('teams-unlinked'))).toContain('Link your Teams user first');
    expect(q('link-teams')!.getAttribute('href')).toBe('/c/c1/accounts');
    expect(toggle('notify-teams')).toBeNull();

    expect(words(q('slack-account'))).toBe('Me');
    expect(words(el)).toContain('in Acme Slack, in your direct messages with the Tinfirm bot.');
    q('test-slack')!.click();
    await settle();
    const test = http.expectOne({ method: 'POST', url: `${MINE}/test` });
    expect(test.request.body).toEqual({ channel: 'SLACK' });
    test.flush({ delivered: true });
    await settle();
    expect(words(q('tested'))).toBe('Sent. It arrives in a moment.');

    toggle('notify-slack').click();
    await settle();
    const put = http.expectOne({ method: 'PUT', url: `${MINE}/slack` });
    expect(put.request.body).toEqual({ enabled: false });
    put.flush(mine({ slack: { offered: true, enabled: false, linked: true, chat: 'Acme Slack' } }));
    await settle();
    expect(isOn('notify-slack')).toBe('false');
    expect(q('test-slack')).toBeNull();
    expect(words(q('slack-account'))).toBe('your linked user');
  });

  it('switches email off, and back when the server refuses', async () => {
    await open(mine());
    expect(words(el)).toContain('To me@example.com, your account’s address.');
    expect(q('channels-off')).toBeNull();
    toggle('notify-email').click();
    await settle();
    const put = http.expectOne({ method: 'PUT', url: `${MINE}/email` });
    expect(put.request.body).toEqual({ enabled: false });
    put.flush(mine({ email: { offered: true, enabled: false, address: 'me@example.com' } }));
    await settle();
    expect(isOn('notify-email')).toBe('false');
    expect(q('test-email')).toBeNull();

    toggle('notify-email').click();
    await settle();
    http
      .expectOne(`${MINE}/email`)
      .flush(problem(409, 'NOTIFICATION_CHANNEL_OFF'), { status: 409, statusText: 'Conflict' });
    await settle();
    expect(isOn('notify-email')).toBe('false');
    expect(words(q('notifications-error'))).toBe('This channel is off now. Load the page again.');
  });

  it('switches push on in this browser, tests it, and off again', async () => {
    await open(mine({ push: { offered: true, publicKey: 'BAECAw', devices: [device('phone')] } }));
    expect(isOn('notify-push')).toBe('false');
    const both = mine({
      push: {
        offered: true,
        publicKey: 'BAECAw',
        devices: [device('here'), device('phone', 'Safari on iPhone')],
      },
    });
    push.switchOn.mockResolvedValue(both);
    push.here.mockResolvedValue('hash-here');
    toggle('notify-push').click();
    await settle();
    expect(push.switchOn).toHaveBeenCalledWith('c1', 'u-me', 'BAECAw');
    expect(isOn('notify-push')).toBe('true');
    expect(words(q('other-devices'))).toContain('Safari on iPhone');
    expect(words(q('other-devices'))).not.toContain('Chrome on Linux');

    q('test-push')!.click();
    await settle();
    const test = http.expectOne({ method: 'POST', url: `${MINE}/test` });
    expect(test.request.body).toEqual({ channel: 'PUSH' });
    test.flush({ delivered: false, problem: 'The push service answered 503.' });
    await settle();
    expect(words(q('tested'))).toBe('Not sent. The push service answered 503.');

    toggle('notify-push').click();
    await settle();
    http.expectOne({ method: 'DELETE', url: `${MINE}/devices/here` }).flush(null);
    await settle();
    expect(push.switchOff).toHaveBeenCalledWith('c1');
    expect(isOn('notify-push')).toBe('false');

    // The other browser is removed from here.
    q('other-devices')!.querySelector('button')!.click();
    await settle();
    http.expectOne({ method: 'DELETE', url: `${MINE}/devices/phone` }).flush(null);
    await settle();
    expect(q('other-devices')).toBeNull();
    expect(notify.success).toHaveBeenCalledWith('Stopped on Safari on iPhone');
  });

  it('says what helps when the browser does not allow it, or has no push service', async () => {
    await open(mine());
    push.switchOn.mockRejectedValueOnce(new PushUnavailable('AbortError'));
    toggle('notify-push').click();
    await settle();
    expect(isOn('notify-push')).toBe('false');
    expect(words(q('push-help'))).toContain('could not reach its push service');

    push.switchOn.mockRejectedValueOnce(new PushNotAllowed('denied'));
    push.support.mockReturnValue('blocked');
    toggle('notify-push').click();
    await settle();
    expect(words(q('push-help'))).toContain('This browser blocks notifications from this site.');
    expect(toggle('notify-push').disabled).toBe(true);
  });

  it('tells an iPhone’s reader to add Tinfirm to the Home Screen', async () => {
    await open(mine(), { support: 'home-screen' });
    expect(words(q('push-help'))).toContain('add Tinfirm to the Home Screen first');
    expect(toggle('notify-push').disabled).toBe(true);
  });

  it('connects Telegram once Start is pressed in the bot', async () => {
    await open(mine());
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    // The page's own timer started before the clock was faked, so a tick is the tab shown again.
    const tick = async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await settle();
    };
    q('telegram-connect')!.click();
    await settle();
    http
      .expectOne({ method: 'POST', url: `${MINE}/telegram` })
      .flush({ url: 'https://t.me/acme_bot?start=abc', expiresAt: '2026-12-29T10:15:00Z' });
    await settle();
    const link = q<HTMLAnchorElement>('telegram-open')!;
    expect(link.href).toBe('https://t.me/acme_bot?start=abc');
    expect(link.rel).toBe('noopener noreferrer');

    const waiting = { offered: true, connected: false, botUsername: 'acme_bot' };
    await tick();
    http.expectOne(MINE).flush(
      mine({
        telegram: {
          ...waiting,
          linkExpiresAt: '2026-12-29T10:15:00Z',
          linkProblem: 'Telegram did not answer.',
        },
      }),
    );
    await settle();
    expect(q('telegram-open')).not.toBeNull();
    expect(words(el)).toContain('Telegram did not answer.');

    await tick();
    http
      .expectOne(MINE)
      .flush(mine({ telegram: { ...waiting, connected: true, account: '@me_myself' } }));
    await settle();
    expect(words(q('telegram-account'))).toBe('@me_myself');
    expect(notify.success).toHaveBeenCalledWith('Telegram connected', 'Messages go to @me_myself.');
    await tick();
    http.expectNone(MINE);

    q('telegram-disconnect')!.click();
    await settle();
    http.expectOne({ method: 'DELETE', url: `${MINE}/telegram` }).flush(null);
    await settle();
    http.expectOne(MINE).flush(mine());
    await settle();
    expect(q('telegram-connect')).not.toBeNull();
  });

  it('offers a new link when one ran out, and when the bot was blocked', async () => {
    await open(
      mine({
        telegram: {
          offered: true,
          connected: true,
          botUsername: 'acme_bot',
          account: '@me_myself',
          problem: 'You blocked the bot.',
        },
      }),
    );
    expect(words(q('telegram-problem'))).toBe('You blocked the bot.');
    expect(words(q('telegram-connect'))).toBe('Connect again');
    q('telegram-connect')!.click();
    await settle();
    http
      .expectOne(`${MINE}/telegram`)
      .flush({ url: 'https://t.me/acme_bot?start=abc', expiresAt: '2026-12-29T10:15:00Z' });
    await settle();
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    http.expectOne(MINE).flush(mine());
    await settle();
    expect(words(q('notifications-error'))).toContain('The link ran out before Start was pressed.');
  });
});
