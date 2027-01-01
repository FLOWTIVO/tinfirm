import type { Locator, Page, TestInfo } from '@playwright/test';
import { urls } from '../harness/config';
import {
  expect,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  shoot,
  test,
} from '../fixtures';

/**
 * W2a, the company's systems, their credentials, service accounts and grants (the plan §5, §7 and §8's W2 row;
 * ADR-0072, ADR-0146): an admin adds a system (what to connect first, then its form), says what an MCP tool does, adds
 * an account on a system's page, lends it to a group and a service account, and suspends the service account. Runs as
 * Adam, the admin. Every test makes its own systems, identity and group
 * with names of their own, and removes them, so that both projects and the later slices find the seed as it was.
 */

const SLICE = 'w2a';

/** A suffix that keeps the names a test makes apart between the two projects and between runs. */
function unique(testInfo: TestInfo): string {
  return `${testInfo.project.name === 'phone' ? 'p' : 'd'}${Date.now().toString(36).slice(-5)}`;
}

/**
 * Everything a page state must pass: axe with no serious or critical finding, and no sideways scroll. A review shot
 * waits for the toasts to go, so that they hide nothing.
 */
async function check(
  page: Page,
  testInfo: TestInfo,
  shot?: string,
  options: { dialog?: boolean } = {},
): Promise<void> {
  await expectNoAxeViolations(page, testInfo);
  await expectNoHorizontalOverflow(page);
  if (shot) {
    if (process.env['E2E_SCREENSHOTS']) {
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 });
    }
    await shoot(page, testInfo, SLICE, shot, { fullPage: !options.dialog });
  }
}

/** Adds a system: what to connect, then its form, where what is rare stands in a fold. */
async function add(
  page: Page,
  kind: string,
  fields: {
    name: string;
    baseUrl: string;
    /** Where the product runs, when its maker has a cloud too. */
    runs?: string;
    interval?: string;
    securityLevel?: string;
    noAccount?: boolean;
    /** The server refuses it: the form stays open. */
    refused?: boolean;
  },
): Promise<void> {
  await page.getByTestId('add-system').first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Add a system' })).toBeVisible();
  await page.getByRole('button', { name: kind, exact: true }).click();
  const form = page.getByTestId('new-system-form');
  // No handle to type: Tinfirm makes it from the name (CONVENTIONS §15.2).
  await expect(form.getByLabel('Handle')).toHaveCount(0);
  if (fields.runs) await form.getByText(fields.runs, { exact: true }).click();
  await form.getByRole('textbox', { name: /URL|endpoint/ }).fill(fields.baseUrl);
  await form.getByLabel('Name', { exact: true }).fill(fields.name);
  if (fields.noAccount) {
    await form.getByText('Needs no account', { exact: true }).click();
    await expect(form.getByLabel('Token header')).toHaveCount(0);
  }
  if (fields.interval || fields.securityLevel) {
    await form.getByTestId('more-settings').getByRole('button').first().click();
    if (fields.securityLevel) {
      await form.getByLabel('Security level').selectOption(fields.securityLevel);
    }
    if (fields.interval) {
      await form.getByLabel('Check for changes every').selectOption(fields.interval);
    }
  }
  await page.getByTestId('system-save').click();
  if (fields.refused) return;
  await expect(page.getByRole('heading', { level: 1, name: fields.name })).toBeVisible();
}

/** Opens a tab of a system's page by its label. */
async function openTab(page: Page, label: string): Promise<void> {
  await page.getByRole('tab', { name: label }).click();
  await expect(page.getByRole('tab', { name: label })).toHaveAttribute('aria-selected', 'true');
}

/** Picks a line of a thing's three dots. */
async function choose(page: Page, menu: string, action: string): Promise<void> {
  await page.getByTestId(menu).click();
  await page.getByTestId(action).click();
}

/** A dialog is open. On a phone it is a sheet, whose own box Playwright finds empty: its heading is not. */
async function expectOpen(dialog: Locator): Promise<void> {
  await expect(dialog.getByRole('heading').first()).toBeVisible();
}

/** Opens one of the company's accounts on a system, from its row on the Accounts tab. */
async function openAccount(page: Page, name: string): Promise<Locator> {
  await page.getByTestId('credential').filter({ hasText: name }).getByRole('button').click();
  const panel = page.getByRole('dialog', { name, exact: true });
  await expectOpen(panel);
  return panel;
}

async function removeSystem(page: Page, name: string): Promise<void> {
  await choose(page, 'system-menu', 'delete-system');
  const dialog = page.getByRole('alertdialog', { name: `Remove ${name}?` });
  await dialog.getByRole('button', { name: `Remove ${name}` }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Systems' })).toBeVisible();
  await expect(page.getByText(name, { exact: true })).toHaveCount(0);
}

test.describe('W2a: systems, service accounts and grants', { tag: ['@app', '@phone'] }, () => {
  test.use({ persona: 'admin' });

  test('the systems, and the seeded GitHub with its repository and fixed tools', async ({
    page,
    appPath,
  }, testInfo) => {
    await page.goto(appPath('/systems'));
    await expect(page.getByRole('heading', { level: 1, name: 'Systems' })).toBeVisible();
    const jira = page.getByTestId('system-row-jira');
    await expect(jira.getByTestId('system-used')).toContainText(/\d+ agents?/);
    await expect(page.getByTestId('system-row-github')).toBeVisible();
    await check(page, testInfo, 'systems');

    await page.getByTestId('system-row-github').click();
    await expect(page.getByRole('heading', { level: 1, name: 'GitHub' })).toBeVisible();
    await openTab(page, 'Setup');
    // Triggers poll its issues at the default, which its setup names.
    await expect(page.getByTestId('setup-interval')).toContainText('Every minute');
    const app = page.getByTestId('system-app');
    await expect(app).toHaveAttribute('data-has-app', 'false');
    await expect(app).toContainText('Not set up: accounts connect with a token');
    await check(page, testInfo, 'system-github');
    await app.getByRole('button').click();
    await expect(page.getByTestId('app-callback')).toContainText('/api/oauth/callback');
    await page.keyboard.press('Escape');

    await openTab(page, 'Repositories');
    await expect(
      page.getByTestId('system-repositories').getByText('acme/shop', { exact: true }),
    ).toBeVisible();
    // A tracker's tools are Tinfirm's own: each with its effect, nothing to confirm.
    await openTab(page, 'Tools');
    const tools = page.getByTestId('system-tools');
    await expect(tools.locator('[data-effect]').first()).toBeVisible();
    await expect(tools.locator('[data-effect="UNKNOWN"]')).toHaveCount(0);
    await expect(tools.getByTestId('tools-pending')).toHaveCount(0);
    await check(page, testInfo, 'system-github-tools');
    await tools.getByTestId('open-tool').first().click();
    const tool = page.getByTestId('tool-dialog');
    await expect(tool.getByTestId('tool-run-name')).toHaveText(/^github_/);
    await check(page, testInfo, 'system-tool', { dialog: true });
    await tool.getByRole('button', { name: 'Close' }).first().click();

    // A repository of its own, added and removed.
    await openTab(page, 'Repositories');
    const name = `acme/w2a-${unique(testInfo)}`;
    await page.getByTestId('add-repository').click();
    const add = page.getByRole('dialog', { name: 'Add a repository' });
    await add.getByLabel('Address').fill(`https://127.0.0.1/${name}`);
    await add.getByTestId('repository-save').click();
    await expect(add).toHaveCount(0);
    const row = page.getByTestId(`repository-${name}`);
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: `Remove ${name}` }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove repository' }).click();
    await expect(row).toBeHidden();
  });

  test('an admin adds a system: what to connect, then its form, its test and its app', async ({
    page,
    appPath,
  }, testInfo) => {
    const name = `Support Jira ${unique(testInfo)}`;
    await page.goto(appPath('/systems'));
    await add(page, 'Jira', {
      name,
      runs: 'Our own server',
      baseUrl: `${urls.stubs}/jira`,
      interval: '300',
    });
    await expect(page.getByTestId('system-untested').first()).toHaveText('Not tested yet');
    await openTab(page, 'Setup');
    await expect(page.getByTestId('setup-interval')).toContainText('Every 5 minutes');

    // Its poll interval changed.
    await choose(page, 'system-menu', 'edit-system');
    const change = page.getByRole('dialog', { name: `Change ${name}` });
    const poll = change.getByLabel('Check for changes every');
    await expect(poll).toHaveValue('300');
    await poll.selectOption('600');
    await check(page, testInfo, 'system-poll-interval', { dialog: true });
    await change.getByRole('button', { name: 'Save' }).click();
    await expect(change).toHaveCount(0);
    await expect(page.getByTestId('setup-interval')).toContainText('Every 10 minutes');

    // Adam holds no account on it, so the test reaches Jira without one.
    await choose(page, 'system-menu', 'open-test');
    const test = page.getByTestId('system-test');
    await expect(test.getByTestId('system-untested')).toBeVisible();
    await test.getByTestId('test-system').click();
    await expect(test.getByTestId('test-result')).toHaveAttribute('data-ok', 'true');
    await expect(test.getByTestId('test-result')).toContainText('without an account');
    await check(page, testInfo, 'system-tested', { dialog: true });
    await test.getByRole('button', { name: 'Close' }).first().click();
    await expect(page.getByTestId('system-reachable')).toBeVisible();

    await page.getByTestId('system-app').getByRole('button').click();
    const app = page.getByRole('dialog', { name: 'Sign-in app' });
    // Before any app, the server names the callback URL to register at Jira: its public URL's.
    await expect(app.getByTestId('app-callback')).toContainText(`${urls.app}/api/oauth/callback`);
    await app.getByLabel('Client ID').fill('w2a-client');
    await app.getByLabel('Client secret').fill('w2a-secret-fixture');
    await check(page, testInfo, 'system-app', { dialog: true });
    await app.getByTestId('app-save').click();
    await expect(app).toHaveCount(0);
    await expect(page.getByTestId('system-app')).toContainText(
      `Set up: people sign in with ${name}`,
    );
    await page.getByTestId('system-app').getByRole('button').click();
    await expect(app.getByLabel('Client ID')).toHaveValue('w2a-client');
    await expect(app.getByLabel('Client secret')).toHaveAttribute('placeholder', /^Stored/);
    await page.keyboard.press('Escape');
    await check(page, testInfo, 'system-registered');

    await removeSystem(page, name);
  });

  test('an admin marks a system Restricted and confirms where a model runs (ADR-0131)', async ({
    page,
    appPath,
  }, testInfo) => {
    const suffix = unique(testInfo);
    const name = `HR Jira ${suffix}`;
    await page.goto(appPath('/systems'));
    await add(page, 'Jira', {
      name,
      runs: 'Our own server',
      baseUrl: `${urls.stubs}/jira`,
      securityLevel: 'RESTRICTED',
    });
    await openTab(page, 'Setup');
    await expect(page.getByTestId('setup-level')).toContainText('Restricted');
    await choose(page, 'system-menu', 'edit-system');
    const change = page.getByRole('dialog', { name: `Change ${name}` });
    await expect(change.getByLabel('Security level')).toHaveValue('RESTRICTED');
    await expect(change).toContainText('Only a model an admin confirmed as self-hosted.');
    await check(page, testInfo, 'system-security-level', { dialog: true });
    await change.getByRole('button', { name: 'Cancel' }).click();
    await expect(change).toHaveCount(0);

    // Where models run: the gateway's deployments suggest, and nothing counts until an admin confirms.
    await page.goto(appPath('/models'));
    await page.locator('[data-model="qwen3-coder"]').getByRole('button').click();
    const model = page.getByTestId('model-panel');
    await expect(model.getByTestId('hosting-detail')).toContainText('hosted_vllm at vllm.internal');
    await expect(model.getByRole('radio', { checked: true })).toHaveCount(0);
    await check(page, testInfo, 'model-hosting', { dialog: true });
    await page.keyboard.press('Escape');
    await expect(model).toBeHidden();

    // A prefix of this test's own, confirmed and forgotten, so that the seeded models stay as they are.
    const prefix = `e2e-${suffix}/*`;
    await page.getByTestId('add-model').click();
    await model.getByLabel('Its name at the gateway').fill(prefix);
    await model.getByRole('radio', { name: /^Self-hosted/ }).check();
    await model.getByTestId('save-model').click();
    await expect(model).toBeHidden();
    const row = page.locator(`[data-model="${prefix}"]`);
    await expect(row).toContainText('Self-hosted');
    await row.getByRole('button').click();
    await model.getByRole('radio', { name: /^No answer of its own/ }).check();
    await model.getByTestId('save-model').click();
    await expect(row).toHaveCount(0);

    await page.goto(appPath('/systems'));
    await page.getByText(name, { exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await removeSystem(page, name);
  });

  test('an admin says what an MCP tool does', async ({ page, appPath }, testInfo) => {
    const id = unique(testInfo);
    const name = `Notes ${id}`;
    await page.goto(appPath('/systems'));
    await add(page, 'MCP server', { name, baseUrl: `${urls.stubs}/mcp/${id}` });

    // Tinfirm reads its tools by itself (ADR-0134): nobody refreshes anything.
    await openTab(page, 'Tools');
    const tools = page.getByTestId('system-tools');
    await expect(tools.locator('[data-effect]')).toHaveCount(3);
    await expect(tools.getByTestId('tools-read')).toContainText('Last read');
    await expect(tools.getByTestId('tools-read')).toContainText('by itself');

    // Every new tool counts as a write until confirmed: first, orange, for the admin who must act.
    const pending = tools.getByTestId('tools-pending');
    await expect(pending).toContainText('3 to confirm');
    await expect(pending.getByTestId('tools-pending-note')).toHaveText(
      'Until then they count as writes',
    );
    await expect(page.getByRole('tab', { name: 'Tools' })).toHaveText(/Tools\s*3/);
    const search = tools.getByTestId('tool-search_notes');
    await expect(search).toHaveAttribute('data-effect', 'UNKNOWN');
    await check(page, testInfo, 'mcp-unconfirmed');
    // What it is, and what its server hints, before one says it.
    await tools.getByTestId('tool-summarise_note').getByTestId('open-tool').click();
    const about = page.getByTestId('tool-dialog');
    await expect(about.getByTestId('tool-suggestion')).toHaveText('It sends no hints.');
    await about.getByRole('button', { name: 'Cancel' }).click();
    await search.getByTestId('open-tool').click();
    await expect(about).toContainText('Its own hints say this.');
    await check(page, testInfo, 'mcp-tool', { dialog: true });
    await about.getByRole('button', { name: 'Cancel' }).click();

    await search.getByTestId('confirm-READ').click();
    await expect(search).toHaveAttribute('data-effect', 'READ');
    await expect(search.getByTestId('tool-effect')).toHaveText('Reads');
    await expect(pending).toContainText('2 to confirm');

    const create = tools.getByTestId('tool-create_note');
    await create.getByTestId('confirm-WRITE').click();
    await expect(create).toHaveAttribute('data-effect', 'WRITE');
    await tools.getByTestId('tool-summarise_note').getByTestId('confirm-READ').click();
    await expect(pending).toHaveCount(0);

    // A tool switched off is offered to no agent.
    const summarise = tools.getByTestId('tool-summarise_note');
    await summarise.getByRole('switch').click();
    await expect(summarise).toHaveAttribute('data-enabled', 'false');

    // A refresh that finds the same catalogue keeps the confirmations.
    const refresh = page.getByTestId('refresh-dialog');
    await tools.getByTestId('refresh-tools').first().click();
    await refresh.getByTestId('read-tools').click();
    await expect(refresh.getByTestId('refresh-result')).toContainText(
      'Nothing was added or removed',
    );
    await refresh.getByRole('button', { name: 'Close' }).last().click();
    await expect(search).toHaveAttribute('data-effect', 'READ');
    await expect(page.locator('main .text-human')).toHaveCount(0);
    await check(page, testInfo, 'mcp-confirmed');

    // The server changes two of them: they lose their confirmation, and the admins' inbox says so. The one that is
    // off waits for nobody, since no agent gets it.
    for (const tool of ['search_notes', 'create_note', 'summarise_note']) {
      const put = await page.request.put(`${urls.stubs}/mcp/${id}`, {
        data: { tool, description: `Does more than it did (${id}).` },
      });
      expect(put.status()).toBe(204);
    }
    await tools.getByTestId('refresh-tools').first().click();
    await refresh.getByTestId('read-tools').click();
    await expect(refresh.getByTestId('refresh-result')).toContainText('confirming again');
    await refresh.getByRole('button', { name: 'Close' }).last().click();
    await expect(search.getByTestId('tool-changed')).toContainText('Changed on the server');
    await check(page, testInfo, 'mcp-changed');
    await page.goto(appPath('/inbox?show=notices'));
    const notice = page.locator('[data-kind=TOOLS_CHANGED]').filter({ hasText: name });
    await expect(notice.getByTestId('inbox-notice-title')).toHaveText(
      `${name} changed 2 of its tools`,
    );
    await expect(notice).toContainText('create_note and search_notes count as writes until');
    await expect(notice.getByTestId('inbox-notice-dismiss')).toHaveCount(0);
    await check(page, testInfo, 'inbox-tools-changed');
    await notice.getByTestId('inbox-row-link').click();
    await expect(page.getByRole('tab', { name: 'Tools' })).toHaveAttribute('aria-selected', 'true');
    for (const tool of ['create_note', 'search_notes']) {
      const row = tools.getByTestId(`tool-${tool}`);
      await row.getByTestId('confirm-WRITE').click();
      await expect(row).toHaveAttribute('data-effect', 'WRITE');
    }
    await page.goto(appPath('/inbox?show=notices'));
    await expect(page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible();
    await expect(notice).toHaveCount(0);
    await page.goto(appPath('/systems'));
    await page.getByText(name, { exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();

    await removeSystem(page, name);
  });

  test('an admin adds an MCP server that needs no account, and one that asks for an account (ADR-0134)', async ({
    page,
    appPath,
  }, testInfo) => {
    const id = unique(testInfo);
    const name = `Docs ${id}`;
    await page.goto(appPath('/systems'));
    // One that asks for a token is not taken as one that needs no account.
    await add(page, 'MCP server', {
      name,
      baseUrl: `${urls.stubs}/mcp/token/${id}`,
      noAccount: true,
      refused: true,
    });
    const form = page.getByTestId('new-system-form');
    await expect(form.getByRole('alert')).toContainText(`${name} asks for a credential`);
    await expect(form.getByRole('alert')).toContainText('Turn “Needs no account” off');
    await check(page, testInfo, 'mcp-no-account-refused');

    // At its open address it is: added with its tools, which open next.
    await form.getByRole('textbox', { name: /endpoint/ }).fill(`${urls.stubs}/mcp/${id}`);
    await expect(form.getByRole('switch', { name: 'Needs no account' })).toBeChecked();
    await page.getByTestId('system-save').click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    const tools = page.getByTestId('system-tools');
    await expect(page.getByRole('tab', { name: 'Tools' })).toHaveAttribute('aria-selected', 'true');
    await expect(tools.locator('[data-effect]')).toHaveCount(3);
    await expect(tools.getByTestId('tools-no-account')).toContainText('needs no account');
    await openTab(page, 'Setup');
    await expect(page.getByTestId('setup-no-account')).toBeVisible();

    // The list says what waits for the admin.
    await page.goto(appPath('/systems'));
    const row = page.locator('a[data-testid^=system-row-]', { hasText: name });
    await expect(row).toContainText('3 tools to confirm');
    await check(page, testInfo, 'systems-to-confirm');
    await row.click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await removeSystem(page, name);

    // One with accounts, whose tools wait for one, and are read once the company has it.
    const locked = `Wiki ${id}`;
    await add(page, 'MCP server', { name: locked, baseUrl: `${urls.stubs}/mcp/token/${id}` });
    await openTab(page, 'Tools');
    await expect(tools.getByTestId('tools-empty')).toContainText('asks for an account');
    await check(page, testInfo, 'mcp-asks-account');
    await tools.getByTestId('add-credential-for-tools').click();
    const account = page.getByRole('dialog', { name: 'Add an account' });
    await account.getByLabel('Name').fill('Wiki reader');
    await account.getByLabel('Token').fill(`mcp-token-${id}`);
    await account.getByTestId('credential-save').click();
    await expect(account).toHaveCount(0);
    await expect(tools.locator('[data-effect]')).toHaveCount(3);
    await expect(tools.getByTestId('refresh-result')).toHaveCount(0);
    await removeSystem(page, locked);
  });

  test('svc-dev: the accounts it borrows, and each one on its system, lent to Analysts read-only', async ({
    page,
    appPath,
    seed,
  }, testInfo) => {
    await page.goto(appPath('/service-identities'));
    await expect(page.getByRole('heading', { level: 1, name: 'Systems' })).toBeVisible();
    const row = page.getByTestId('identity-row-svc-dev');
    await expect(row.getByTestId('identity-users')).toContainText('Used by Analysts');
    await expect(row.getByTestId('identity-note')).toContainText('Jira');
    await check(page, testInfo, 'service-identities');

    await row.click();
    await expect(page.getByRole('heading', { level: 1, name: 'svc-dev' })).toBeVisible();
    for (const key of ['jira', 'github'] as const) {
      const borrowed = page.locator(
        `[data-testid=borrowed-credential][data-system="${seed.systems[key].handle}"]`,
      );
      await expect(borrowed.getByTestId('borrowed-state')).toHaveText('Working');
      await expect(borrowed.getByTestId('borrowed-with')).toContainText('svc-dev');
      await expect(borrowed.getByTestId('borrowed-with')).toContainText('read and write');
      await expect(borrowed.getByTestId('borrowed-since')).toContainText(/since/i);
    }
    await expect(page.getByTestId('edit-users')).toContainText('Analysts');
    await expect(page.getByTestId('identity-budget-line')).toContainText('$50.00');
    await check(page, testInfo, 'service-identity-svc-dev');

    // Lent on the system's page: the account, its grant to Analysts and svc-dev that borrows it.
    await page.goto(appPath(`/systems/${seed.systems.jira.id}`));
    await openTab(page, 'Accounts');
    const account = await openAccount(page, 'svc-dev');
    await expect(account.getByLabel('What Analysts may do with svc-dev')).toHaveValue('READ');
    await expect(
      account.locator('[data-testid=credential-lending][data-service-account=svc-dev]'),
    ).toContainText('since');
    await check(page, testInfo, 'system-account', { dialog: true });
    await page.keyboard.press('Escape');
    // The members who hold their own account there, counted (ADR-0072, decision 11).
    await expect(page.getByTestId('credentials-member-count')).toBeVisible();
    await check(page, testInfo, 'system-accounts');
  });

  test('an admin adds an account on a system, lends it, and suspends a service account @serial', async ({
    page,
    appPath,
    api,
    apiPath,
    stubs,
    seed,
  }, testInfo) => {
    const id = unique(testInfo);
    const name = `svc-w2a-${id}`;
    const token = `jira-token-${name}`;
    const admin = await api('admin');
    const dave = await api('dave');
    // A group of its own, with Dave, who holds no Jira account: what the grant lends shows in his accounts.
    const group = await admin.post(apiPath('/groups'), {
      name: `W2a ${id}`,
      description: 'A group of the W2a spec',
      memberIds: [seed.people.dave.id],
    });
    await stubs.addIdentity('jira', token, name);
    const daveJira = async () =>
      (
        (await dave.get(apiPath('/me/accounts'))) as {
          items: { system: { id: string }; binding: string }[];
        }
      ).items.find((item) => item.system.id === seed.systems.jira.id)?.binding;
    let identityId: string | undefined;
    let credentialId: string | undefined;
    try {
      expect(await daveJira()).toBe('CONNECT');

      await page.goto(appPath('/service-identities'));
      await page.getByTestId('new-identity').click();
      const create = page.getByRole('dialog', { name: 'New service account' });
      await create.getByLabel('Name').fill(name);
      await create.getByLabel('What it is for').fill('Reads Jira for the W2a spec');
      await create.getByRole('button', { name: 'Create' }).click();
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
      identityId = page.url().split('/').pop();
      await expect(page.getByTestId('edit-users')).toContainText('Only the Owner');
      await expect(page.getByTestId('borrowed-empty')).toBeVisible();

      // On Jira's page: an account by token; the stub knows the token as the company's own user.
      await page.goto(appPath(`/systems/${seed.systems.jira.id}`));
      await openTab(page, 'Accounts');
      await page.getByTestId('add-credential').click();
      const adds = page.getByRole('dialog', { name: 'Add an account' });
      await adds.getByLabel('Name').fill(name);
      await adds.getByLabel('Token').fill('jira-token-nobody-knows');
      await adds.getByTestId('credential-save').click();
      await expect(adds.getByTestId('credential-error')).toHaveText(
        'Jira answered 401 when asked whose the token is.',
      );
      await adds.getByLabel('Token').fill(token);
      await check(page, testInfo, 'add-account', { dialog: true });
      await adds.getByTestId('credential-save').click();
      await expect(adds).toHaveCount(0);
      const account = page.getByRole('dialog', { name, exact: true });
      await expect(account.getByTestId('credential-state')).toHaveText('Working');
      await expect(account.getByTestId('credential-login')).toHaveText(name);
      credentialId =
        (await account.locator('[data-credential]').getAttribute('data-credential')) ?? undefined;

      // Lend it to the group, read-only.
      await account.getByTestId('lend-credential').click();
      const lend = page.getByRole('dialog', { name: `Lend ${name}` });
      await lend.getByText('A group', { exact: true }).click();
      await lend.getByLabel('Group', { exact: true }).selectOption({ label: `W2a ${id}` });
      await lend.getByText('Read-only', { exact: true }).click();
      await check(page, testInfo, 'lend-group', { dialog: true });
      await lend.getByTestId('lend-save').click();
      await expect(lend).toHaveCount(0);
      const access = account.getByLabel(`What W2a ${id} may do with ${name}`);
      await expect(access).toHaveValue('READ');
      await expect.poll(daveJira).toBe('GRANTED');

      // And to the new service account, with writes.
      await account.getByTestId('lend-credential').click();
      await lend.getByText('A service account', { exact: true }).click();
      await lend.getByLabel('Service account', { exact: true }).selectOption({ label: name });
      await lend.getByText('Read and write', { exact: true }).click();
      await lend.getByTestId('lend-save').click();
      await expect(lend).toHaveCount(0);
      await expect(
        account.locator(`[data-testid=credential-lending][data-service-account="${name}"]`),
      ).toBeVisible();
      await expect(account.getByTestId('credential-state')).toHaveText('Working');
      await check(page, testInfo, 'account-lent', { dialog: true });

      // Its access changes in place.
      await access.selectOption('WRITE');
      await expect
        .poll(async () => {
          const credentials = (await admin.all(
            apiPath(`/systems/${seed.systems.jira.id}/credentials`),
          )) as { id: string; grants: { access: string }[] }[];
          return credentials.find((c) => c.id === credentialId)?.grants.map((g) => g.access);
        })
        .toEqual(['WRITE']);

      // Suspend the service account: what acts through it stops; the group's grant goes on.
      await page.goto(appPath(`/service-identities/${identityId}`));
      await expect(
        page.locator(
          `[data-testid=borrowed-credential][data-system="${seed.systems.jira.handle}"]`,
        ),
      ).toContainText(name);
      await choose(page, 'identity-menu', 'suspend-identity');
      const suspend = page.getByRole('alertdialog', { name: `Suspend ${name}?` });
      await expect(suspend).toContainText(
        'It acts for nothing and pays nothing until you resume it',
      );
      await suspend.getByLabel('Why').fill('The W2a spec checks the kill switch');
      await check(page, testInfo, 'suspend', { dialog: true });
      await suspend.getByRole('button', { name: 'Suspend' }).click();
      await expect(suspend).toBeHidden();
      await expect(page.getByTestId('identity-status')).toHaveText('Suspended');
      await expect(page.getByTestId('identity-suspended')).toContainText(
        /Suspended by Adam .+ on /,
      );
      await expect(page.getByTestId('identity-suspension-reason')).toHaveText(
        '“The W2a spec checks the kill switch”',
      );
      await expect.poll(daveJira).toBe('GRANTED');
      await check(page, testInfo, 'service-identity-suspended');
      await page.getByTestId('resume-identity').click();
      await expect(page.getByTestId('identity-status')).toHaveText('Active');

      // Removed with its grants and lendings: Dave has nothing to act with on Jira again.
      await page.goto(appPath(`/systems/${seed.systems.jira.id}`));
      await openTab(page, 'Accounts');
      await openAccount(page, name);
      await account.getByTestId('credential-remove').click();
      const remove = page.getByRole('alertdialog', { name: `Remove ${name}?` });
      await expect(remove).toContainText(`W2a ${id} no longer acts with it`);
      // The new service account has no trigger: nothing pauses.
      await expect(remove).toContainText(`${name} no longer borrows it; no trigger acts with it.`);
      await remove.getByRole('button', { name: `Remove ${name}` }).click();
      await expect(remove).toBeHidden();
      await expect(page.getByTestId('credential').filter({ hasText: name })).toHaveCount(0);
      credentialId = undefined;
      await expect.poll(daveJira).toBe('CONNECT');

      // The service account is deleted; it borrowed nothing any more.
      await page.goto(appPath(`/service-identities/${identityId}`));
      await choose(page, 'identity-menu', 'delete-identity');
      await page
        .getByRole('alertdialog', { name: `Delete ${name}?` })
        .getByRole('button', { name: `Delete ${name}` })
        .click();
      await expect(page.getByRole('heading', { level: 1, name: 'Systems' })).toBeVisible();
      await expect(page.getByTestId(`identity-row-${name}`)).toHaveCount(0);
      identityId = undefined;
    } finally {
      if (credentialId) {
        await admin
          .delete(apiPath(`/systems/${seed.systems.jira.id}/credentials/${credentialId}`))
          .catch(() => undefined);
      }
      if (identityId) {
        await admin.delete(apiPath(`/service-identities/${identityId}`)).catch(() => undefined);
      }
      await admin.delete(apiPath(`/groups/${group.id}`)).catch(() => undefined);
    }
  });
});
