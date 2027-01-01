import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Locator, Page, TestInfo } from '@playwright/test';
import type { Api } from '../harness/api';
import { urls } from '../harness/config';
import { waitFor } from '../harness/http-util';
import { deliverSlackEvent, slackDirectMessage, slackWorkspace } from '../harness/slack-stub';
import { deliverWebhook } from '../harness/webhook-sender';
import {
  expect,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  shoot,
  test,
} from '../fixtures';

/**
 * W6, chats and the webhook (package 5's UI; the plan §5 and §7's W6 row): an admin adds a Slack system, stores
 * its signing secret, sets its bot (which only the bot's own workspace may replace) and sees its channels; a member
 * links their Slack user through the sign-in link the bot sends, sees the link on Accounts and picks the agent of
 * their direct messages, and an admin removes the link on Members; an admin adds a webhook, maps it against a
 * sample, sees a delivery and rotates its secret; an admin adds a feed that is not public and stores its token.
 * Slack is the harness's stub (slack-stub.ts): a bot token
 * `xoxb-e2e-<TAG>-…` is the bot of the workspace `T<TAG>`. Every test makes its own systems, workspace and service
 * identity, and removes them.
 */

const SLICE = 'w6';
const SIGNING_SECRET = 'e2e-signing-secret-0123456789abcdef'; // gitleaks:allow (test fixture)

/** A tag that keeps the names and workspaces of a test apart between the two projects and between runs. */
function unique(testInfo: TestInfo): string {
  return `${testInfo.project.name === 'phone' ? 'P' : 'D'}${Date.now().toString(36).slice(-5).toUpperCase()}`;
}

/** Axe with no serious or critical finding, no sideways scroll, and a review shot once the toasts are gone. */
async function check(page: Page, testInfo: TestInfo, shot?: string, dialog = false): Promise<void> {
  await expectNoAxeViolations(page, testInfo);
  await expectNoHorizontalOverflow(page);
  if (shot) {
    if (process.env['E2E_SCREENSHOTS']) {
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 });
    }
    await shoot(page, testInfo, SLICE, shot, { fullPage: !dialog });
  }
}

/** Opens a tab of a system's page by its label. */
async function openTab(page: Page, label: string): Promise<void> {
  await page.getByRole('tab', { name: label }).click();
  await expect(page.getByRole('tab', { name: label })).toHaveAttribute('aria-selected', 'true');
}

/** Opens "Add a system" from the list and picks what to connect; answers the form. */
async function addSystem(page: Page, path: string, kind: string): Promise<Locator> {
  await page.goto(path);
  await page.getByTestId('add-system').first().click();
  await page.getByRole('button', { name: kind, exact: true }).click();
  const form = page.getByTestId('new-system-form');
  await expect(form.getByLabel('Handle')).toHaveCount(0);
  return form;
}

/** Opens a line of the setup by what it is about. */
async function openLine(page: Page, testId: string): Promise<void> {
  await page.getByTestId(testId).getByRole('button').click();
}

/** Runs the system's test from its three dots and answers its panel. */
async function openTest(page: Page): Promise<Locator> {
  await page.getByTestId('system-menu').click();
  await page.getByTestId('open-test').click();
  return page.getByTestId('system-test');
}

async function newServiceIdentity(admin: Api, path: (s: string) => string, name: string) {
  return admin.post(path('/service-identities'), { name, description: 'Holds the Slack bot' });
}

test.describe('W6: chats', { tag: ['@app', '@phone'] }, () => {
  test('an admin adds a Slack system, stores its secret and sets its bot', async ({
    adminPage: page,
    api,
    apiPath,
    appPath,
  }, testInfo) => {
    const tag = unique(testInfo);
    const workspace = slackWorkspace(tag);
    const other = slackWorkspace(`${tag}X`);
    const name = `Slack ${tag}`;
    const admin = await api('admin');
    const identity = await newServiceIdentity(admin, apiPath, `svc-slack-${tag.toLowerCase()}`);
    let systemId: string | undefined;
    try {
      const form = await addSystem(page, appPath('/systems'), 'Slack');
      await form.getByLabel('Name', { exact: true }).fill(name);
      await expect(form.getByRole('radio', { name: /^Events API/ })).toBeChecked();
      await check(page, testInfo, 'add-slack');
      await page.getByTestId('system-save').click();
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
      systemId = page.url().split('/').pop()!.split('?')[0];

      // A new system opens at its setup: no bot, the addresses to set at Slack, and the signing secret to store.
      await expect(page.getByTestId('system-no-bot')).toHaveText('No bot yet');
      await expect(page.getByTestId('chat-bot')).toContainText('Not set');
      await expect(page.getByTestId('secret-signingSecret')).toHaveAttribute('data-set', 'false');
      await check(page, testInfo, 'slack-new');
      await openLine(page, 'chat-app');
      const app = page.getByTestId('chat-app-dialog');
      await expect(app.getByTestId('chat-url-0')).toContainText(
        `${urls.app}/api/chat/slack/${systemId}/events`,
      );
      await check(page, testInfo, 'slack-app', true);
      await page.keyboard.press('Escape');

      // The signing secret, written and never shown again.
      await openLine(page, 'secret-signingSecret');
      const secret = page.getByRole('dialog', { name: 'Signing secret' });
      await secret.getByLabel('Signing secret').fill(SIGNING_SECRET);
      await secret.getByTestId('secret-save').click();
      await expect(secret).toBeHidden();
      await expect(page.getByTestId('secret-signingSecret')).toHaveAttribute('data-set', 'true');

      // The bot: the service account that holds it, and the bot token Slack checks.
      await openLine(page, 'chat-bot');
      const bot = page.getByRole('dialog', { name: 'The bot' });
      await bot.getByLabel('Borrowed by').selectOption({ label: identity.name });
      await bot.getByLabel('Bot token').fill(workspace.botToken);
      await check(page, testInfo, 'set-bot', true);
      await bot.getByTestId('bot-save').click();
      await expect(bot).toBeHidden();
      await expect(page.getByTestId('chat-bot')).toHaveAttribute('data-bot-set', 'true');
      await expect(page.getByTestId('chat-bot')).toContainText(identity.name);

      // Test checks the bot and the secret.
      const test = await openTest(page);
      await test.getByTestId('test-system').click();
      await expect(test.getByTestId('test-result')).toHaveAttribute('data-ok', 'true');
      await expect(test.getByTestId('test-result')).toContainText("the bot's token is accepted");
      await test.getByRole('button', { name: 'Close' }).last().click();
      // The channels the bot is in: public ones; a private one only to a member in it.
      await openTab(page, 'Channels');
      const channels = page.getByTestId('chat-channels');
      await expect(channels.getByTestId('channel')).toHaveCount(2);
      await expect(channels).toContainText('support');
      await expect(channels).not.toContainText('e2e-private');
      await check(page, testInfo, 'slack-ready');

      // Only the bot of this workspace replaces it: another workspace's token is refused in words.
      await openTab(page, 'Setup');
      await openLine(page, 'chat-bot');
      await expect(bot.getByTestId('bot-holder')).toContainText(identity.name);
      await expect(bot.getByTestId('bot-workspace')).toContainText(workspace.teamId);
      await bot.getByLabel('New bot token').fill(other.botToken);
      await bot.getByTestId('bot-save').click();
      await expect(bot.getByTestId('bot-form-error')).toContainText(
        'This token belongs to another workspace or another bot than the system’s.',
      );
      await check(page, testInfo, 'bot-mismatch', true);

      // Another service account cannot take the bot while one holds it.
      const second = await newServiceIdentity(admin, apiPath, `svc-other-${tag.toLowerCase()}`);
      try {
        const refused = await admin.raw('PUT', apiPath(`/systems/${systemId}/bot`), {
          principalId: second.id,
          token: workspace.botToken,
        });
        expect(refused.status()).toBe(409);
        expect((await refused.json()).code).toBe('BOT_ACCOUNT_IN_USE');
      } finally {
        await admin.delete(apiPath(`/service-identities/${second.id}`));
      }

      // Removing the bot leaves the system without one.
      await page.getByTestId('remove-bot').click();
      const remove = page.getByRole('alertdialog', { name: `Remove the bot of ${name}?` });
      await remove.getByRole('button', { name: 'Remove the bot' }).click();
      await expect(page.getByTestId('chat-bot')).toHaveAttribute('data-bot-set', 'false');
    } finally {
      if (systemId) await admin.delete(apiPath(`/systems/${systemId}`)).catch(() => undefined);
      await admin.delete(apiPath(`/service-identities/${identity.id}`)).catch(() => undefined);
    }
  });

  test('a member links their Slack user through the bot’s link, and an admin can remove it', async ({
    pageAs,
    adminPage,
    api,
    apiPath,
    appPath,
    seed,
    slack,
  }, testInfo) => {
    const tag = unique(testInfo);
    const workspace = slackWorkspace(tag);
    const user = `U${tag}A`;
    const admin = await api('admin');
    const identity = await newServiceIdentity(admin, apiPath, `svc-slack-${tag.toLowerCase()}`);
    const system = await admin.post(apiPath('/systems'), {
      name: `Slack ${tag}`,
      kind: 'SLACK',
      slack: { transport: 'EVENTS_API' },
    });
    try {
      await admin.put(apiPath(`/systems/${system.id}/chat/secrets`), {
        signingSecret: SIGNING_SECRET,
      });
      await admin.put(apiPath(`/systems/${system.id}/bot`), {
        principalId: identity.id,
        token: workspace.botToken,
      });
      await slack.setUser(user, 'Alice Novak');

      // Alice writes to the bot; it answers with her sign-in link.
      const status = await deliverSlackEvent(
        urls.server,
        system.id,
        SIGNING_SECRET,
        slackDirectMessage(workspace, user, 'Hello, Tinfirm'),
      );
      expect(status).toBe(200);
      const link = await waitFor('the bot’s sign-in link', async () => {
        for (const post of await slack.posts(`D${user}`)) {
          const found = /\/link\/[0-9a-f-]+#[A-Za-z0-9_-]+/.exec(JSON.stringify(post.body));
          if (found) return found[0];
        }
        return undefined;
      });
      expect(link.startsWith(`/link/${seed.companyId}#`)).toBe(true);

      const page = await pageAs('alice');
      await page.goto(link);
      await expect(page.getByTestId('link-title')).toHaveText(
        `Link the Slack user ${user} to your account?`,
      );
      // The token left the address.
      // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- built from the test's own values, never input
      await expect(page).toHaveURL(new RegExp(`/link/${seed.companyId}$`));
      await expect(page.getByTestId('link-who')).toContainText(
        `of the workspace ${workspace.teamName} (${workspace.teamId}), on Slack ${tag}, to your account alice@acme.test`,
      );
      await expect(page.getByTestId('link-warning')).toContainText(
        'Its display name, Alice Novak, is one anyone can set.',
      );
      await expect(page.getByTestId('link-owner-notice')).toBeVisible();
      await check(page, testInfo, 'link-confirm');

      await page.getByTestId('link-confirm').click();
      await expect(page.getByTestId('link-title')).toHaveText('Your chat account is linked');
      await check(page, testInfo, 'link-done');

      // Both sides are told: the bot in the direct message.
      await waitFor('the bot’s “Linked to …”', async () =>
        (await slack.posts(`D${user}`)).some((post) => /Linked to/.test(JSON.stringify(post.body)))
          ? true
          : undefined,
      );

      // The link is used: opened again (a new page load, not a change of the hash), it says so.
      await page.goto('about:blank');
      await page.goto(link);
      await expect(page.getByTestId('link-refused')).toHaveAttribute('data-code', 'CHAT_LINK_USED');
      await check(page, testInfo, 'link-used');

      // Alice's Accounts lists the link, with Unlink.
      await page.getByRole('link', { name: 'Go to Tinfirm' }).click();
      await page.goto(appPath('/accounts'));
      const row = page.locator(`[data-testid=account][data-system="${system.id}"]`);
      await expect(row).toContainText('Linked');
      await row.scrollIntoViewIfNeeded();
      await check(page, testInfo, 'accounts-chats');
      await row.getByRole('button').click();
      const chat = page.getByTestId('chat-panel');
      await expect(chat.getByTestId('chat-facts')).toContainText('Alice Novak');
      await expect(chat.getByTestId('chat-unlink')).toBeVisible();
      // Their direct messages go to the agent they pick.
      await chat.locator('#chat-default-agent').selectOption({ label: 'Analyst (@analyst)' });
      await expect
        .poll(async () => (await (await api('alice')).get(apiPath('/me/chat'))).defaultAgentId)
        .toBe(seed.agent.id);
      await check(page, testInfo, 'accounts-chat-link', true);
      await (await api('alice')).put(apiPath('/me/chat'), { defaultAgentId: null });

      // An admin sees the link on Members, and removes it.
      await adminPage.goto(appPath('/members'));
      await adminPage.getByTestId('member-alice@acme.test').getByRole('button').click();
      const panel = adminPage.getByTestId('member-dialog');
      const chip = panel.locator(`[data-testid="member-account-Slack ${tag}"]`);
      await expect(chip).toBeVisible();
      await check(adminPage, testInfo, 'members-chat-link');
      await chip.getByTestId('remove-member-chat-account').click();
      const dialog = adminPage.getByRole('alertdialog', {
        name: `Remove the Slack ${tag} link of Alice Analyst?`,
      });
      await dialog.getByRole('button', { name: 'Remove the link' }).click();
      await expect(chip).toHaveCount(0);

      await page.reload();
      await expect(row).toContainText('Not linked');
    } finally {
      await admin.delete(apiPath(`/systems/${system.id}`)).catch(() => undefined);
      await admin.delete(apiPath(`/service-identities/${identity.id}`)).catch(() => undefined);
    }
  });

  test('an admin adds a sender that signs its own way, and enters the secret it made', async ({
    adminPage: page,
    api,
    apiPath,
    appPath,
  }, testInfo) => {
    const name = `Linear ${unique(testInfo)}`;
    const admin = await api('admin');
    // The secret the sender made. TEST FIXTURE ONLY.
    const secret = 'senders-own-test-secret';
    let systemId: string | undefined;
    try {
      const form = await addSystem(page, appPath('/systems'), 'Webhook');
      await form.getByLabel('Who sends it').selectOption('Linear');
      await form.getByLabel('Name', { exact: true }).fill(name);
      await expect(form.getByLabel('How it proves it is them')).toHaveValue('BODY_SIGNATURE');
      await form.getByTestId('more-settings').getByRole('button').first().click();
      await expect(form.getByLabel('Signature header')).toHaveValue('Linear-Signature');
      await expect(form.getByLabel('Time it was sent, in the body')).toHaveValue(
        '/webhookTimestamp',
      );
      await check(page, testInfo, 'add-webhook-own-signature');
      await page.getByTestId('system-save').click();
      await expect(page.getByRole('heading', { level: 1, name: `${name} is added` })).toBeVisible();
      await expect(page.getByTestId('webhook-own-secret-hint')).toBeVisible();
      await page.getByText('I have copied the secret').click();
      await page.getByTestId('webhook-secret-done').click();
      await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
      systemId = page.url().split('/').pop()!.split('?')[0];

      // The sender's own secret, in place of Tinfirm's.
      await openTab(page, 'Setup');
      await openLine(page, 'rotate-secret');
      const rotate = page.getByRole('alertdialog', { name: `Rotate the secret of ${name}?` });
      await rotate.getByText(`${name} made its own secret`).click();
      await rotate.getByLabel('The sender’s secret').fill(secret);
      await check(page, testInfo, 'webhook-own-secret', true);
      await rotate.getByRole('button', { name: 'Use this secret' }).click();
      await expect(rotate).toBeHidden();
      await expect(page.getByTestId('webhook-scheme-shown')).toContainText('Linear-Signature');
      await check(page, testInfo, 'webhook-own-signature');

      const body = { type: 'Issue', action: 'create', webhookTimestamp: Date.now() };
      const deliver = (payload: Record<string, unknown>, delivery: string, key = secret) =>
        deliverWebhook(urls.server, systemId!, key, payload, { linear: { delivery } });
      expect((await deliver(body, 'd-1')).status).toBe(202);
      // The same body under another id, one sent ten minutes ago, and one signed with another secret.
      expect(await deliver(body, 'd-2')).toEqual({ status: 200, body: { duplicate: true } });
      expect(
        (await deliver({ ...body, webhookTimestamp: Date.now() - 600_000 }, 'd-3')).status,
      ).toBe(401);
      expect((await deliver({ ...body, n: 2 }, 'd-4', 'another-test-secret')).status).toBe(401);
    } finally {
      if (systemId) await admin.delete(apiPath(`/systems/${systemId}`)).catch(() => undefined);
    }
  });

  test('an admin adds a feed that is not public, and Tinfirm reads it with its token', async ({
    adminPage: page,
    api,
    apiPath,
    appPath,
  }, testInfo) => {
    const name = `Private feed ${unique(testInfo)}`;
    const admin = await api('admin');
    // The token the feed's host gave. TEST FIXTURE ONLY.
    const token = 'feed-reader-test-token';
    const feed = createServer((request, response) => {
      if (request.headers['private-token'] !== token) {
        response.writeHead(401).end();
        return;
      }
      response
        .writeHead(200, { 'content-type': 'application/rss+xml' })
        .end(
          '<rss version="2.0"><channel><title>Releases</title><link>https://git.example.test</link>' +
            '<item><guid>v1</guid><title>Version 1</title></item></channel></rss>',
        );
    });
    await new Promise<void>((listening) => feed.listen(0, '127.0.0.1', listening));
    const host = `127.0.0.1:${(feed.address() as AddressInfo).port}`;
    let systemId: string | undefined;
    try {
      const form = await addSystem(page, appPath('/systems'), 'Feed');
      await form.getByLabel('Feed URL').fill(`http://${host}/releases.atom`);
      await form.getByLabel('Name', { exact: true }).fill(name);
      await check(page, testInfo, 'add-feed');
      await page.getByTestId('system-save').click();
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
      systemId = page.url().split('/').pop()!.split('?')[0];

      await openTab(page, 'Setup');
      const test = await openTest(page);
      await test.getByTestId('test-system').click();
      await expect(test.getByTestId('test-result')).toContainText('it is not public');
      await check(page, testInfo, 'feed-not-public', true);
      await test.getByRole('button', { name: 'Close' }).last().click();

      await openLine(page, 'feed-token');
      const add = page.getByRole('dialog', { name: 'Token of the feed' });
      await expect(add).toContainText(host);
      await add.getByLabel('It goes as').selectOption('HEADER');
      await add.getByLabel('Header').fill('PRIVATE-TOKEN');
      await add.getByLabel('Token', { exact: true }).fill(token);
      await check(page, testInfo, 'feed-token', true);
      await add.getByTestId('feed-token-save').click();
      await expect(add).toBeHidden();
      await expect(test.getByTestId('test-result')).toContainText('Read 1 item');
      await check(page, testInfo, 'feed-read', true);
      await test.getByRole('button', { name: 'Close' }).last().click();
      await expect(page.getByTestId('feed-token')).toContainText('In the header PRIVATE-TOKEN');
      await check(page, testInfo, 'feed-with-token');

      // Another host never gets it.
      await openLine(page, 'setup-address');
      const change = page.getByRole('dialog', { name: `Change ${name}` });
      await change.getByLabel('Feed URL').fill('https://feeds.example.test/releases.atom');
      await expect(change.getByTestId('system-feed-token-warning')).toBeVisible();
      await check(page, testInfo, 'feed-token-lost', true);
      await change.getByRole('button', { name: 'Cancel' }).click();
      await expect(change).toBeHidden();

      await openLine(page, 'feed-token');
      await add.getByTestId('remove-feed-token').click();
      await page.getByTestId('confirm-remove-feed-token').click();
      await expect(page.getByTestId('feed-token')).toContainText('None: read as a public feed');
    } finally {
      if (systemId) await admin.delete(apiPath(`/systems/${systemId}`)).catch(() => undefined);
      feed.close();
    }
  });

  test('an admin adds a webhook, maps it against a sample, sees a delivery and rotates its secret', async ({
    adminPage: page,
    api,
    apiPath,
    appPath,
  }, testInfo) => {
    const tag = unique(testInfo);
    const name = `Ops alerts ${tag}`;
    const admin = await api('admin');
    let systemId: string | undefined;
    try {
      const form = await addSystem(page, appPath('/systems'), 'Webhook');
      await form.getByLabel('Name', { exact: true }).fill(name);
      await expect(form.getByLabel('How it proves it is them')).toHaveValue('STANDARD');
      await check(page, testInfo, 'add-webhook');
      await page.getByTestId('system-save').click();

      // The secret, once, before the page.
      await expect(page.getByRole('heading', { level: 1, name: `${name} is added` })).toBeVisible();
      const said = page.getByTestId('webhook-secret');
      const secret = /whsec_\S+/.exec((await said.textContent())!)![0];
      await check(page, testInfo, 'webhook-secret');
      await page.getByText('I have copied the secret').click();
      await page.getByTestId('webhook-secret-done').click();
      await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
      systemId = page.url().split('/').pop()!.split('?')[0];
      await openTab(page, 'Setup');
      await expect(page.getByTestId('webhook-url')).toContainText(
        `${urls.app}/api/hooks/${systemId}`,
      );
      await check(page, testInfo, 'webhook-setup');

      // The mapping, saved, then tried against a sample delivery.
      await openTab(page, 'Mapping');
      await page.getByLabel('Event', { exact: true }).fill('/action');
      await page.getByLabel('What it is about').fill('/issue/key');
      await page.getByLabel('Its title').fill('/issue/title');
      await page.getByTestId('mapping-save').click();
      // Saved, not only saving: the button is disabled while the request is out as well, and a try made
      // before the server has the mapping reads the old one. The notice goes once the saved mapping is back.
      await expect(page.getByTestId('mapping-save')).toBeDisabled();
      await page.getByTestId('mapping-try-open').click();
      const tries = page.getByTestId('mapping-try');
      await expect(tries.getByTestId('mapping-try-saved')).toBeHidden();
      const sample = { action: 'opened', issue: { key: `OPS-${tag}`, title: 'Disk full' } };
      await page.locator('#mapping-sample').fill(JSON.stringify(sample, null, 2));
      await page.getByTestId('mapping-try-run').click();
      await expect(page.getByTestId('mapping-result')).toContainText(`OPS-${tag}`);
      await expect(page.getByTestId('mapping-triggers')).toContainText(
        'No trigger starts on it yet',
      );
      await check(page, testInfo, 'webhook-mapped', true);
      await tries.getByRole('button', { name: 'Close' }).last().click();

      // A signed delivery arrives and is listed, with what the mapping read.
      const answer = await deliverWebhook(urls.server, systemId, secret, sample);
      expect(answer.status).toBe(202);
      const forged = await deliverWebhook(
        urls.server,
        systemId,
        'whsec_bm90IHRoZSBzZWNyZXQ',
        sample,
      );
      expect(forged.status).toBe(401);
      await openTab(page, 'Deliveries');
      await page.getByTestId('deliveries-reload').click();
      const delivery = page.getByTestId('delivery');
      await expect(delivery).toHaveCount(1);
      await expect(delivery).toHaveAttribute('data-status', 'NO_TRIGGER');
      await expect(delivery).toContainText(`OPS-${tag}`);
      await delivery.getByRole('button').click();
      await expect(page.getByTestId('delivery-body')).toContainText('Disk full');
      await check(page, testInfo, 'webhook-delivery', true);
      await page.keyboard.press('Escape');
      await check(page, testInfo, 'webhook-deliveries');

      // Rotate: the new secret once; the old one still accepted meanwhile.
      await openTab(page, 'Setup');
      await openLine(page, 'rotate-secret');
      await page
        .getByRole('alertdialog', { name: `Rotate the secret of ${name}?` })
        .getByTestId('confirm-rotate-secret')
        .click();
      const rotated = page.getByRole('dialog', { name: `The new secret of ${name}` });
      const next = /whsec_\S+/.exec(
        (await rotated.getByTestId('webhook-secret').textContent())!,
      )![0];
      expect(next).not.toBe(secret);
      await check(page, testInfo, 'webhook-rotated', true);
      await rotated.getByText('I have copied the secret').click();
      await rotated.getByTestId('rotated-done').click();
      expect((await deliverWebhook(urls.server, systemId, next, { ...sample, n: 2 })).status).toBe(
        202,
      );
      expect(
        (await deliverWebhook(urls.server, systemId, secret, { ...sample, n: 3 })).status,
      ).toBe(202);

      // The company's limits on chats and webhooks, a section of Settings.
      await page.goto(appPath('/settings/limits'));
      const limits = page.getByTestId('chat-rates');
      await expect(limits.getByLabel('Deliveries a minute, at most')).not.toHaveValue('');
      await limits.scrollIntoViewIfNeeded();
      await check(page, testInfo, 'settings-limits');
    } finally {
      if (systemId) await admin.delete(apiPath(`/systems/${systemId}`)).catch(() => undefined);
    }
  });
});
