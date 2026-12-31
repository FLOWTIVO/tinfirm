import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { NotificationSettings } from '../../../api/generated/models';
import {
  fakeCurrentCompany,
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { notificationsDetail, NotificationSettingsSection } from './notification-settings';
import { SettingsData } from './settings-data';

const BASE = '/api/companies/c1';
const SETTINGS = `${BASE}/notifications/settings`;
const TOKEN = '123456789:TEST-ONLY-never-a-token-of-a-bot_01234';

function settings(overrides: Partial<NotificationSettings> = {}): NotificationSettings {
  return {
    agents: 0,
    email: { configured: true, enabled: false, from: 'tinfirm@acme.example', members: 0 },
    push: { enabled: false, members: 0 },
    slack: { chats: [], enabled: false, members: 0 },
    teams: { chats: [], enabled: false, members: 0 },
    telegram: { connected: false, members: 0 },
    ...overrides,
  };
}

const CONNECTED = settings({
  telegram: { connected: true, botUsername: 'acme_bot', members: 2 },
});

it('says the channels that are on in the words of the settings’ index', () => {
  expect(notificationsDetail(undefined)).toBe('');
  expect(notificationsDetail(settings())).toBe('Inbox only');
  expect(
    notificationsDetail({
      ...CONNECTED,
      email: { configured: true, enabled: true, members: 1 },
      push: { enabled: true, members: 1 },
    }),
  ).toBe('Email, push and Telegram');
  expect(
    notificationsDetail({
      ...settings(),
      slack: { chats: ['Slack'], enabled: true, members: 1 },
      teams: { chats: ['Teams'], enabled: true, members: 1 },
    }),
  ).toBe('Slack and Teams');
});

describe('NotificationSettingsSection (ADR-0133)', () => {
  let fixture: ComponentFixture<NotificationSettingsSection>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  async function open(answer: NotificationSettings) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        notifier.provider,
        SettingsData,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(NotificationSettingsSection);
    el = fixture.nativeElement;
    await settle();
    // The other sections' states, which the settings' index reads.
    http.match((r) => r.url !== SETTINGS).forEach((req) => req.flush({ items: [] }));
    http.expectOne(SETTINGS).flush(answer);
    await settle();
  }

  const q = <E extends HTMLElement = HTMLElement>(id: string) =>
    el.querySelector<E>(`[data-testid=${id}]`);
  const toggle = (id: string) => el.querySelector<HTMLButtonElement>(`#${id}`)!;
  const isOn = (id: string) => toggle(id).getAttribute('aria-checked');

  afterEach(() => http.verify());

  it('switches email and push on, each at once and alone', async () => {
    await open(settings());
    expect(words(q('notifying-agents'))).toContain('No agent may notify people yet.');
    toggle('email-channel').click();
    await settle();
    const email = http.expectOne({ method: 'PUT', url: SETTINGS });
    expect(email.request.body).toEqual({ emailEnabled: true });
    email.flush(
      settings({
        agents: 1,
        email: { configured: true, enabled: true, from: 'a@b.c', members: 3 },
      }),
    );
    await settle();
    expect(isOn('email-channel')).toBe('true');
    expect(words(q('email-members'))).toBe('Used by 3 members.');
    expect(words(q('notifying-agents'))).toContain('One agent may notify people.');
    expect(notify.success).toHaveBeenCalledWith('Email notifications on');

    toggle('push-channel').click();
    await settle();
    const push = http.expectOne({ method: 'PUT', url: SETTINGS });
    expect(push.request.body).toEqual({ pushEnabled: true });
    push.flush(problem(500), { status: 500, statusText: 'Error' });
    await settle();
    expect(isOn('push-channel')).toBe('false');
    expect(q('notification-settings-error')).not.toBeNull();
  });

  it('says who sets up a mail server when there is none', async () => {
    await open(settings({ email: { configured: false, enabled: false, members: 0 } }));
    expect(toggle('email-channel').disabled).toBe(true);
    expect(words(q('email-unconfigured'))).toContain('TINFIRM_MAIL_HOST');
  });

  it('switches a chat on once a system of its kind has a bot, and says where to add one', async () => {
    const slack = { chats: ['Acme Slack'], enabled: false, members: 0 };
    await open(settings({ slack }));
    expect(toggle('teams-channel').disabled).toBe(true);
    expect(words(q('teams-unavailable'))).toContain('No Teams system with a working Tinfirm bot.');
    expect(q('teams-unavailable')!.querySelector('a')!.getAttribute('href')).toBe('/c/c1/systems');

    expect(words(q('slack-chats'))).toBe('Acme Slack');
    toggle('slack-channel').click();
    await settle();
    const put = http.expectOne({ method: 'PUT', url: SETTINGS });
    expect(put.request.body).toEqual({ slackEnabled: true });
    put.flush(settings({ slack: { ...slack, enabled: true, members: 2 } }));
    await settle();
    expect(isOn('slack-channel')).toBe('true');
    expect(words(q('slack-members'))).toBe('Used by 2 members.');
    expect(notify.success).toHaveBeenCalledWith('Slack notifications on');

    // Its bot went meanwhile: the switch goes back.
    toggle('slack-channel').click();
    await settle();
    http
      .expectOne(SETTINGS)
      .flush(problem(409, 'BOT_NOT_SET'), { status: 409, statusText: 'Conflict' });
    await settle();
    expect(isOn('slack-channel')).toBe('true');
  });

  it('switches off a chat whose bot is gone', async () => {
    await open(
      settings({
        teams: {
          chats: [],
          enabled: true,
          members: 0,
          lastFailure: { at: '2026-12-29T10:00:00Z', reason: 'The app was removed or blocked' },
        },
      }),
    );
    expect(words(q('teams-failure'))).toContain('The app was removed or blocked');
    toggle('teams-channel').click();
    await settle();
    const put = http.expectOne({ method: 'PUT', url: SETTINGS });
    expect(put.request.body).toEqual({ teamsEnabled: false });
    put.flush(settings());
    await settle();
    expect(toggle('teams-channel').disabled).toBe(true);
  });

  it('shows the last failure of a channel', async () => {
    await open(
      settings({
        email: {
          configured: true,
          enabled: true,
          from: 'a@b.c',
          members: 1,
          lastFailure: {
            at: '2026-12-29T10:00:00Z',
            reason: 'The mail server refused the sender.',
          },
        },
      }),
    );
    expect(words(q('email-failure'))).toContain('The mail server refused the sender.');
  });

  it('connects a bot with its token, which it never sends when it cannot be one', async () => {
    await open(settings());
    typeInto(el.querySelector('#telegram-token'), 'acme_bot');
    await settle();
    submitForm(q('telegram-form'));
    await settle();
    expect(words(q('telegram-invalid'))).toContain('A token is digits, a colon, then letters');

    typeInto(el.querySelector('#telegram-token'), ` ${TOKEN} `);
    await settle();
    submitForm(q('telegram-form'));
    await settle();
    const put = http.expectOne({ method: 'PUT', url: `${SETTINGS}/telegram` });
    expect(put.request.body).toEqual({ token: TOKEN });
    put.flush(problem(400, 'TELEGRAM_TOKEN_REFUSED'), { status: 400, statusText: 'Bad Request' });
    await settle();
    expect(words(q('notification-settings-error'))).toContain('Telegram does not know this token.');

    submitForm(q('telegram-form'));
    await settle();
    http.expectOne(`${SETTINGS}/telegram`).flush(CONNECTED);
    await settle();
    expect(words(q('telegram-bot'))).toBe('@acme_bot');
    expect(words(q('telegram-members'))).toBe('Used by 2 members.');
    expect(q('telegram-form')).toBeNull();
  });

  it('gives the bot a new token, and disconnects it only once confirmed', async () => {
    await open(CONNECTED);
    q('telegram-replace')!.click();
    await settle();
    expect(words(el)).toContain('A new token of the same bot keeps every member connected.');
    typeInto(el.querySelector('#telegram-token'), TOKEN);
    await settle();
    submitForm(q('telegram-form'));
    await settle();
    http.expectOne(`${SETTINGS}/telegram`).flush(CONNECTED);
    await settle();
    expect(q('telegram-form')).toBeNull();

    q('telegram-disconnect')!.click();
    await settle();
    http.expectNone({ method: 'DELETE', url: `${SETTINGS}/telegram` });
    document.querySelector<HTMLElement>('[data-testid=telegram-disconnect-confirm]')!.click();
    await settle();
    http.expectOne({ method: 'DELETE', url: `${SETTINGS}/telegram` }).flush(null);
    await settle();
    http.expectOne(SETTINGS).flush(settings());
    await settle();
    expect(q('telegram-form')).not.toBeNull();
  });
});
