import type { NotificationSettings } from '../../../api/generated/models';
import { closePage, type OpenPage, overlay } from '../../../testing/open-page';
import { type Answer, Refuse } from '../../../testing/serve';
import { openSection } from '../../../testing/settings-section';
import { submitForm, typeInto } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { channelRows, NotificationSettingsSection } from './notification-settings';

const SETTINGS = '/api/companies/c1/notifications/settings';
const PUT = `PUT ${SETTINGS}`;
const BOT = `${SETTINGS}/telegram`;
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

describe('channelRows', () => {
  const notes = (of: NotificationSettings) =>
    Object.fromEntries(
      channelRows(of).map((row) => [row.id, `${row.note}${row.off ? ' (off)' : ''}`]),
    );

  it('says who has each channel on, or what it still needs', () => {
    expect(
      notes(
        settings({
          email: { configured: false, enabled: false, members: 0 },
          push: { enabled: true, members: 1 },
          slack: { chats: ['Acme Slack'], enabled: true, members: 2 },
        }),
      ),
    ).toEqual({
      email: 'This Tinfirm has no mail server (off)',
      push: '1 member has it on',
      slack: '2 members have it on',
      teams: 'Connect Teams under Systems first (off)',
    });
    expect(notes(settings())['email']).toBe('No member has it on yet');
  });
});

describe('NotificationSettingsSection (ADR-0133)', () => {
  let page: OpenPage<NotificationSettingsSection>;

  const open = async (saved: NotificationSettings) => {
    page = await openSection(NotificationSettingsSection, 'notifications', {
      [`GET ${SETTINGS}`]: saved,
    });
  };
  const toggle = (id: string) => page.el.querySelector<HTMLButtonElement>(`#${id}-channel`)!;
  const row = (id: string) => words(toggle(id).closest('app-switch-row'));

  afterEach(() => closePage(page));

  it('switches email and push on, each at once and alone', async () => {
    await open(settings());
    expect(words(page.find('notifying-agents'))).toBe('No agent may tell people anything yet');
    const [email] = await page.click(toggle('email'), {
      [PUT]: settings({
        agents: 1,
        email: { configured: true, enabled: true, from: 'a@b.c', members: 3 },
      }),
    });
    expect(email.request.body).toEqual({ emailEnabled: true });
    expect(toggle('email').ariaChecked).toBe('true');
    expect(row('email')).toContain('3 members have it on');
    expect(words(page.find('notifying-agents'))).toBe('1 agent may tell people something');
    expect(page.notify.success).toHaveBeenCalledWith('Email notifications on');

    const [push] = await page.click(toggle('push'), { [PUT]: new Refuse(500, 'INTERNAL') });
    expect(push.request.body).toEqual({ pushEnabled: true });
    expect(toggle('push').ariaChecked).toBe('false');
    expect(page.find('notification-settings-error')).not.toBeNull();
  });

  it('says who sets up a mail server when there is none', async () => {
    await open(settings({ email: { configured: false, enabled: false, members: 0 } }));
    expect(toggle('email').disabled).toBe(true);
    expect(words(page.find('email-how'))).toContain('TINFIRM_MAIL_HOST');
  });

  it('switches a chat on once a system of its kind has a bot, and says where to add one', async () => {
    const slack = { chats: ['Acme Slack'], enabled: false, members: 0 };
    await open(settings({ slack }));
    expect(toggle('teams').disabled).toBe(true);
    expect(page.find('teams-how')!.querySelector('a')!.getAttribute('href')).toBe('/c/c1/systems');
    expect(words(page.find('slack-how'))).toContain('the Tinfirm bot of Acme Slack');

    const [put] = await page.click(toggle('slack'), {
      [PUT]: settings({ slack: { ...slack, enabled: true, members: 2 } }),
    });
    expect(put.request.body).toEqual({ slackEnabled: true });
    expect(page.notify.success).toHaveBeenCalledWith('Slack notifications on');

    // Its bot went meanwhile: the switch goes back.
    await page.click(toggle('slack'), { [PUT]: new Refuse(409, 'BOT_NOT_SET') });
    expect(toggle('slack').ariaChecked).toBe('true');
  });

  it('switches off a chat whose bot is gone, and shows why its last message failed', async () => {
    const lastFailure = { at: '2026-12-29T10:00:00Z', reason: 'The app was removed or blocked' };
    await open(settings({ teams: { chats: [], enabled: true, members: 0, lastFailure } }));
    expect(words(page.find('teams-failure'))).toMatch(
      /^Last message failed .*: The app was removed or blocked ·$/,
    );
    const [put] = await page.click(toggle('teams'), { [PUT]: settings() });
    expect(put.request.body).toEqual({ teamsEnabled: false });
    expect(toggle('teams').disabled).toBe(true);
  });

  describe('the company’s Telegram bot', () => {
    const connect = async (token: string, routes: Record<string, Answer> = {}) => {
      typeInto(overlay()!.querySelector('#telegram-token'), token);
      await page.answer();
      submitForm(overlay()!.querySelector('#telegram-form'));
      return page.answer(routes);
    };

    it('connects with its token, which is never sent when it cannot be one', async () => {
      await open(settings());
      await page.click(page.find('telegram'));
      expect(await connect('acme_bot')).toEqual([]);
      expect(words(page.find('telegram-panel'))).toContain('A token is digits, a colon');

      const [put] = await connect(` ${TOKEN} `, {
        [`PUT ${BOT}`]: new Refuse(400, 'TELEGRAM_TOKEN_REFUSED'),
      });
      expect(put.request.body).toEqual({ token: TOKEN });
      expect(words(page.find('telegram-error'))).toContain('Telegram does not know this token.');

      await connect(TOKEN, { [`PUT ${BOT}`]: CONNECTED });
      expect(page.find('telegram-panel')).toBeNull();
      expect(words(page.find('telegram'))).toContain('@acme_bot · 2 members have it on');
      expect(page.notify.success).toHaveBeenCalledWith(
        'Telegram connected',
        'Members start @acme_bot from their Notifications page.',
      );
    });

    it('takes a new token', async () => {
      await open(CONNECTED);
      await page.click(page.find('telegram'));
      expect(words(page.find('telegram-panel'))).toContain('The same bot keeps its members.');
      await connect(TOKEN, { [`PUT ${BOT}`]: CONNECTED });
      expect(page.find('telegram-panel')).toBeNull();
    });

    it('is disconnected only after a question', async () => {
      await open(CONNECTED);
      await page.click(page.find('telegram'));
      expect(await page.click(page.find('telegram-disconnect'))).toEqual([]);
      await page.click(page.find('telegram-disconnect-confirm'), {
        [`DELETE ${BOT}`]: null,
        [`GET ${SETTINGS}`]: settings(),
      });
      expect(page.button('Connect Telegram')).not.toBeNull();
      expect(page.notify.success).toHaveBeenCalledWith(
        'Telegram disconnected',
        'It had 2 members.',
      );
    });
  });
});
