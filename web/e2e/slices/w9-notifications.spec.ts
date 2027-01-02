import type { Page } from '@playwright/test';
import type { Body } from '../harness/api.ts';
import { company, urls } from '../harness/config.ts';
import { waitFor } from '../harness/http-util.ts';
import { linkSlackUser } from '../harness/slack-link.ts';
import {
  expect,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  shoot,
  test,
} from '../fixtures';
import { openEditorSection } from '../agent-pages';

/**
 * W9, notifications (ADR-0133): an agent whose editor allows it tells the person of its conversation something, which
 * their inbox shows; an admin switches the company's channels on, and each member takes push in their browser, or, once
 * they linked their Slack user, a direct message of the Tinfirm bot (on the harness's stub of Slack). The
 * browser's own push service is out of reach here, so a test gives the page the subscription that service would; the
 * worker, its scope and what it shows are the real ones.
 */

// The whole Chromium: its headless shell, which Playwright takes by default, tells every page that notifications are
// denied, also where a test grants them.
test.use({ channel: 'chromium' });

/** A push subscription as Chromium's push service answers it, with the keys of RFC 8291's example. */
async function fakePushService(page: Page, endpoint: string): Promise<void> {
  await page.context().grantPermissions(['notifications']);
  await page.addInitScript((url) => {
    let applicationServerKey: ArrayBuffer | null = null;
    let subscribed = sessionStorage.getItem('e2e-push') === 'on';
    const subscription = {
      endpoint: url,
      get options() {
        return { applicationServerKey, userVisibleOnly: true };
      },
      toJSON: () => ({
        endpoint: url,
        keys: {
          p256dh:
            'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
          auth: 'BTBZMqHH6r4Tts7J_aSIgg',
        },
      }),
      unsubscribe: async () => {
        subscribed = false;
        sessionStorage.removeItem('e2e-push');
        return true;
      },
    };
    PushManager.prototype.subscribe = async (options) => {
      applicationServerKey = (options!.applicationServerKey as Uint8Array<ArrayBuffer>).slice()
        .buffer;
      subscribed = true;
      sessionStorage.setItem('e2e-push', 'on');
      return subscription as unknown as PushSubscription;
    };
    PushManager.prototype.getSubscription = async () =>
      subscribed ? (subscription as unknown as PushSubscription) : null;
  }, endpoint);
}

test.describe('W9: notifications', { tag: '@app' }, () => {
  test(
    'an agent tells the person of its conversation something, once its editor allows it',
    { tag: '@phone' },
    async ({ alicePage: page, api, apiPath, appPath, runner, startConversation }, testInfo) => {
      const phone = testInfo.project.name === 'phone';
      const alice = await api('alice');
      const agent: Body = await alice.post(apiPath('/agents'), {
        name: `Reporter ${testInfo.project.name} ${Date.now()}`,
        runtimes: ['CLAUDE_CODE'],
        systems: [],
      });
      try {
        await alice.put(apiPath(`/agents/${agent.id}/settings/me`), { model: company.agent.model });

        await page.goto(appPath(`/agents/${agent.id}/edit`));
        const runs = await openEditorSection(page, 'runs');
        const allowed = runs.getByRole('switch', { name: 'Notifications' });
        await expect(allowed).not.toBeChecked();
        await runs.getByText('Notifications', { exact: true }).click();
        await expect(allowed).toBeChecked();
        await page.getByTestId('save-agent').click();
        await page.getByTestId('confirm-save').click();
        await expect
          .poll(async () => (await alice.get(apiPath(`/agents/${agent.id}`))).notificationsAllowed)
          .toBe(true);

        const { conversation, run } = await startConversation('alice', 'Tell me when it is done.', {
          agentId: agent.id,
        });
        expect(run.tools.map((tool) => tool.name)).toContain('notify');
        const ack = await runner.tool(run.runId, {
          tool: 'notify',
          arguments: {
            title: 'The release notes are ready',
            message:
              'Version 2.4 is out.\nThree tickets still miss a description:\n- SHOP-1\n- SHOP-2',
          },
          endTurn: true,
        });
        expect(ack.status).toBe('DONE');

        await page.goto(appPath('/inbox'));
        const notice = page
          .locator('[data-testid=inbox-notice][data-kind=NOTIFICATION]')
          .filter({ hasText: agent.name });
        await expect(notice).toContainText('The release notes are ready');
        await expect(notice).toContainText('Version 2.4 is out.');
        await expectNoAxeViolations(page, testInfo);
        if (phone) await expectNoHorizontalOverflow(page);
        await shoot(page, testInfo, 'w9', 'inbox');
        // It opens whole, beside the list or over it, with the conversation it came from.
        await notice.getByTestId('inbox-row-open').click();
        const opened = page.getByTestId('inbox-item');
        await expect(opened.getByTestId('inbox-open-text')).toContainText('- SHOP-2');
        await expect(
          opened.locator(`a[href$="${appPath(`/conversations/${conversation.id}`)}"]`).first(),
        ).toBeVisible();
        await expectNoAxeViolations(page, testInfo);
        await shoot(page, testInfo, 'w9', 'inbox-message');
        await opened.getByTestId('inbox-open-dismiss').click();
        await expect(notice).toHaveCount(0);
      } finally {
        await alice.delete(apiPath(`/agents/${agent.id}`));
      }
    },
  );

  test(
    'an admin switches push on, and a member takes it in their browser @serial',
    { tag: '@phone' },
    async ({ alicePage: page, adminPage, api, apiPath, appPath, seed }, testInfo) => {
      const phone = testInfo.project.name === 'phone';
      const admin = await api('admin');
      await admin.put(apiPath('/notifications/settings'), { pushEnabled: false });
      const endpoint = `https://fcm.googleapis.com/fcm/send/e2e-${testInfo.project.name}`;
      try {
        await adminPage.goto(appPath('/settings/notifications'));
        await expect(adminPage.getByTestId('notification-settings')).toContainText(
          'This Tinfirm has no mail server',
        );
        const push = adminPage.getByRole('switch', { name: 'Send push notifications' });
        await push.click();
        await expect(push).toBeChecked();
        await expect(push).toHaveAccessibleDescription('No member has it on yet');
        await expectNoAxeViolations(adminPage, testInfo);
        if (phone) await expectNoHorizontalOverflow(adminPage);
        await shoot(adminPage, testInfo, 'w9', 'company-settings');

        await fakePushService(page, endpoint);
        await page.goto(appPath('/notifications'));
        await expect(page.getByTestId('channels-off')).toContainText(
          'Email, Slack, Teams and Telegram are off for the whole company.',
        );
        const here = page.getByRole('switch', {
          name: phone ? 'Notify me on this phone' : 'Notify me on this browser',
        });
        await expect(here).toBeEnabled();
        await here.click();
        await expect(here).toBeChecked();
        await expect(page.getByTestId('send-test')).toContainText('To everything that is on');
        await expectNoAxeViolations(page, testInfo);
        if (phone) await expectNoHorizontalOverflow(page);
        await shoot(page, testInfo, 'w9', 'my-notifications');

        // The worker runs under the company's own scope and shows what the server sends.
        const worker = page.context().serviceWorkers()[0]!;
        expect(new URL(worker.url()).pathname).toBe('/push-worker.js');
        const path = appPath('/inbox');
        const shown = await worker.evaluate(async (navigate) => {
          const scope = globalThis as unknown as ServiceWorkerGlobalScope;
          const notification = { title: 'Reporter', body: 'Done.', tag: 'n1', navigate };
          const event = new PushEvent('push', {
            data: JSON.stringify({ web_push: 8030, notification }),
          });
          const waits: Promise<unknown>[] = [];
          event.waitUntil = (promise) => void waits.push(promise);
          scope.dispatchEvent(event);
          await Promise.all(waits);
          const opened: string[] = [];
          scope.clients.openWindow = async (url) => {
            opened.push(String(url));
            return null;
          };
          const all = await scope.registration.getNotifications();
          for (const target of all) {
            const click = new NotificationEvent('notificationclick', { notification: target });
            const clicks: Promise<unknown>[] = [];
            click.waitUntil = (promise) => void clicks.push(promise);
            scope.dispatchEvent(click);
            await Promise.all(clicks);
          }
          return {
            scope: new URL(scope.registration.scope).pathname,
            shown: all.map((n) => [n.title, n.body, n.tag]),
            opened: opened.map((url) => new URL(url).pathname),
          };
        }, path);
        expect(shown).toEqual({
          scope: `/c/${seed.companyId}/`,
          shown: [['Reporter', 'Done.', 'n1']],
          opened: [path],
        });

        // Still on after a reload; off again deletes it at the server.
        await page.reload();
        await expect(here).toBeChecked();
        await here.click();
        await expect(here).not.toBeChecked();
        const mine: Body = await (await api('alice')).get(apiPath('/me/notifications'));
        expect(mine.push.devices).toEqual([]);
      } finally {
        await admin.put(apiPath('/notifications/settings'), { pushEnabled: false });
      }
    },
  );

  test(
    'an admin switches Slack on, and a member who linked their user gets a direct message @serial',
    { tag: '@phone' },
    async (
      { alicePage: page, adminPage, api, apiPath, appPath, runner, slack, startConversation },
      testInfo,
    ) => {
      const phone = testInfo.project.name === 'phone';
      const alice = await api('alice');
      const admin = await api('admin');
      const link = await linkSlackUser({
        admin,
        member: alice,
        path: apiPath,
        serverUrl: urls.server,
        slack,
        tag: `N${phone ? 'P' : 'D'}${Date.now().toString(36).slice(-5).toUpperCase()}`,
        displayName: 'Alice Analyst',
      });
      const agent: Body = await alice.post(apiPath('/agents'), {
        name: `Messenger ${testInfo.project.name} ${Date.now()}`,
        runtimes: ['CLAUDE_CODE'],
        systems: [],
        notificationsAllowed: true,
      });
      try {
        await alice.put(apiPath(`/agents/${agent.id}/settings/me`), { model: company.agent.model });
        await adminPage.goto(appPath('/settings/notifications'));
        await adminPage.getByText('Who carries each message').click();
        await expect(adminPage.getByTestId('slack-how')).toContainText(link.systemName);
        await expect(
          adminPage.getByRole('switch', { name: 'Send notifications by Teams' }),
        ).toBeDisabled();
        const slackSwitch = adminPage.getByRole('switch', { name: 'Send notifications by Slack' });
        await slackSwitch.click();
        await expect(slackSwitch).toBeChecked();
        await expect(slackSwitch).toHaveAccessibleDescription('1 member has it on');
        await expectNoAxeViolations(adminPage, testInfo);
        if (phone) await expectNoHorizontalOverflow(adminPage);
        await shoot(adminPage, testInfo, 'w9', 'company-settings-slack');

        await page.goto(appPath('/notifications'));
        await expect(page.getByTestId('slack-account')).toHaveText('Alice Analyst');
        await expect(page.getByRole('switch', { name: 'Notify me by Slack' })).toBeChecked();
        await page.getByTestId('send-test').click();
        await expect(page.getByTestId('tested')).toHaveText(
          'Sent to Slack. It arrives in a moment.',
        );
        await expectNoAxeViolations(page, testInfo);
        if (phone) await expectNoHorizontalOverflow(page);
        await shoot(page, testInfo, 'w9', 'my-notifications-slack');

        const { conversation, run } = await startConversation('alice', 'Tell me when it is done.', {
          agentId: agent.id,
        });
        const ack = await runner.tool(run.runId, {
          tool: 'notify',
          arguments: { title: 'Done', message: 'All *12* checks passed.' },
          endTurn: true,
        });
        expect(ack.status).toBe('DONE');
        const sent = await waitFor('the notification in Slack', async () =>
          (await slack.posts(`D${link.chatUserId}`)).find((post) =>
            JSON.stringify(post.body).includes('All *12* checks passed.'),
          ),
        );
        expect(sent.body['username']).toBe(`${agent.name} (Tinfirm agent)`);
        expect(JSON.stringify(sent.body['blocks'])).toContain(`/conversations/${conversation.id}`);
      } finally {
        await admin.put(apiPath('/notifications/settings'), { slackEnabled: false });
        await alice.delete(apiPath(`/agents/${agent.id}`));
        await link.remove();
      }
    },
  );
});
