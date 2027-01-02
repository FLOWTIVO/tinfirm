import type { Browser, Locator, Page, TestInfo } from '@playwright/test';
import { Api } from '../harness/api.ts';
import { root, spareCompany, urls } from '../harness/config.ts';
import { ScriptedRunner } from '../harness/scripted-runner.ts';
import {
  expect,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  shoot,
  test,
} from '../fixtures';

/** W2b's review screenshots go to docs/screenshots/web/w2b/. */
const SLICE = 'w2b';

/** A suffix that keeps the names a test makes apart between the two projects and between runs. */
function unique(testInfo: TestInfo): string {
  return `${testInfo.project.name}-${Date.now().toString(36)}`;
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
    // A dialog covers the viewport only: its shot is of the viewport, not of the whole page under it.
    await shoot(page, testInfo, SLICE, shot, { fullPage: !options.dialog });
  }
}

async function openPage(page: Page, path: string, heading: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
}

/** The fake LiteLLM down (every admin call answers 503) or up again. */
async function setLiteLlmDown(down: boolean): Promise<void> {
  const response = await fetch(`${urls.control}/litellm/down`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ down }),
  });
  expect(response.ok).toBe(true);
}

/** The root, the instance admin, as an API client and as a page with the project's viewport. */
async function rootSession(
  browser: Browser,
  page: Page,
  testInfo: TestInfo,
): Promise<{ api: Api; page: Page }> {
  const api = await Api.login(urls.server, root.email, root.password);
  const state = testInfo.outputPath('root-state.json');
  await api.saveStorageState(state);
  const context = await browser.newContext({
    storageState: state,
    viewport: page.viewportSize(),
    isMobile: testInfo.project.use.isMobile,
    hasTouch: testInfo.project.use.hasTouch,
    deviceScaleFactor: testInfo.project.use.deviceScaleFactor,
    baseURL: testInfo.project.use.baseURL,
  });
  return { api, page: await context.newPage() };
}

/** A runner host's row on Runner hosts, by the host's name. */
function hostRow(page: Page, name: string): Locator {
  return page.locator(`li[data-host="${name}"]`);
}

/** The host's row among those that are online. */
function online(page: Page, name: string): Locator {
  return page.getByRole('list', { name: 'Online' }).locator(`li[data-host="${name}"]`);
}

/** Opens a runner host's page from its row. */
async function openHost(page: Page, name: string): Promise<void> {
  await hostRow(page, name).getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

/**
 * W2b, the company's setup (the plan §5, §7 and §8): models and budgets, runner hosts, people, settings and
 * the audit log, as the admin (persona 'admin') unless a test says otherwise. The phone project runs it too. Every
 * test puts back what it changed (the gateway, a budget, the switch, its own hosts, people and groups), so that both
 * projects and the later slices find the seed.
 */
test.describe('W2b: company setup', { tag: ['@app', '@phone'] }, () => {
  test.use({ persona: 'admin' });

  test('models: the bundled gateway is configured and tested @serial', async ({
    page,
    appPath,
    api,
    apiPath,
  }, testInfo) => {
    // The address of before the page was split still leads here (ADR-0146).
    await openPage(page, appPath('/model-access'), 'Model gateway');
    const status = page.getByTestId('gateway-status');
    await expect(status).toHaveAttribute('data-state', 'READY');
    await expect(page.locator('#gateway-BUNDLED')).toBeChecked();
    await expect(page.getByTestId('save-gateway')).toHaveCount(0);
    await page.getByTestId('test-gateway').click();
    await expect(page.getByTestId('test-result')).toContainText('serves 4 models');
    await check(page, testInfo, 'model-gateway');

    // With LiteLLM down the test fails in words, and the relay is off until a test passes.
    await setLiteLlmDown(true);
    try {
      await page.getByTestId('test-gateway').click();
      await expect(page.getByTestId('test-result')).toContainText(
        'Tinfirm could not reach the model gateway',
      );
      await expect(status).toHaveAttribute('data-state', 'FAILED');
      await expect(status).toContainText('Nothing is paid by a budget until a test passes.');
      await check(page, testInfo, 'model-gateway-test-failed');
    } finally {
      await setLiteLlmDown(false);
      const admin = await api('admin');
      await admin.post(apiPath('/model-settings/test'));
      expect((await admin.get(apiPath('/model-settings'))).relayEnabled).toBe(true);
    }
    await page.getByTestId('test-gateway').click();
    await expect(status).toHaveAttribute('data-state', 'READY');
  });

  test('models: where one runs, and its use without a price @serial', async ({
    page,
    appPath,
    api,
    apiPath,
  }, testInfo) => {
    await openPage(page, appPath('/models'), 'Models and spend');
    await expect(page.getByTestId('open-gateway')).toContainText('Ready');
    // The gateway has no price for the self-hosted model, so no budget pays for it (ADR-0135).
    const needs = page.getByTestId('model-rows').filter({ hasText: 'Need you' });
    const qwen = needs.locator('[data-model="qwen3-coder"]');
    await expect(qwen).toBeVisible();
    await expect(page.locator('[data-model="claude-sonnet-4-5"]')).toBeVisible();
    await check(page, testInfo, 'models');

    // An admin may allow it by its name, and the page says that no budget limits it then.
    await qwen.getByRole('button').click();
    const panel = page.getByTestId('model-panel');
    await expect(panel.getByTestId('hosting-detail')).toContainText('counts as cloud');
    const without = panel.getByRole('switch', { name: 'Use it without a price' });
    await expect(without).toBeChecked({ checked: false });
    await without.click();
    await check(page, testInfo, 'model', { dialog: true });
    await panel.getByTestId('save-model').click();
    await expect(panel).toBeHidden();
    const allowed = apiPath('/model-settings/models-without-price');
    try {
      await expect
        .poll(async () =>
          (await (await api('admin')).get(allowed)).items.map((m: { model: string }) => m.model),
        )
        .toEqual(['qwen3-coder']);
    } finally {
      await page.locator('[data-model="qwen3-coder"]').getByRole('button').click();
      await expect(without).toBeChecked();
      await without.click();
      await panel.getByTestId('save-model').click();
      await expect(panel).toBeHidden();
    }
    await expect.poll(async () => (await (await api('admin')).get(allowed)).items).toEqual([]);
  });

  test('budgets: a service account’s budget, its own and back to the default @serial', async ({
    page,
    appPath,
    api,
    apiPath,
    seed,
  }, testInfo) => {
    const admin = await api('admin');
    const access = apiPath(`/principals/${seed.serviceIdentity.id}/model-access`);
    try {
      await openPage(page, appPath('/budgets'), 'Models and spend');
      await expect(page.getByTestId('open-default-budget')).toContainText('Everyone gets $50');
      await page.getByTestId('open-default-budget').click();
      const everyone = page.getByTestId('default-budget-panel');
      await expect(everyone.locator('#default-budget')).toHaveValue('50');
      await expect(everyone.locator('#budget-period-count')).toHaveValue('30');
      await check(page, testInfo, 'budget-of-everyone', { dialog: true });
      await page.keyboard.press('Escape');
      await expect(everyone).toBeHidden();
      await check(page, testInfo, 'budgets');

      const svcDev = page.getByTestId('identity-budget-svc-dev');
      await svcDev.getByRole('button').click();
      const panel = page.getByTestId('budget-panel');
      await expect(panel.locator('#budget-default')).toBeChecked();
      await panel.locator('#budget-own').check();
      await panel.getByLabel('Amount').fill('20');
      await panel.getByText('Only these', { exact: true }).click();
      await panel.getByLabel('claude-haiku-4-5').check();
      await check(page, testInfo, 'budget', { dialog: true });
      await panel.getByTestId('save-budget').click();
      await expect(panel).toBeHidden();
      await expect(svcDev).toContainText('of $20');
      const own = await admin.get(access);
      expect(own).toMatchObject({
        budgetUsd: 20,
        budgetOverridden: true,
        models: ['claude-haiku-4-5'],
      });

      await svcDev.getByRole('button').click();
      await expect(panel.locator('#budget-own')).toBeChecked();
      await panel.locator('#budget-default').check();
      await panel.getByText('The default', { exact: true }).last().click();
      await panel.getByTestId('save-budget').click();
      await expect(panel).toBeHidden();
      await expect(svcDev).toContainText('of $50');
    } finally {
      const now = await admin.get(access);
      if (now.budgetOverridden || now.modelsOverridden) {
        await admin.patch(access, { clearBudget: true, clearModels: true });
      }
    }
    expect(await admin.get(access)).toMatchObject({
      budgetOverridden: false,
      modelsOverridden: false,
    });
  });

  test('models: until the gateway is set up, the page says every new conversation is refused', async ({
    browser,
    page,
  }, testInfo) => {
    // The spare company the stack declares, which the root owns and nothing sets up (ADR-0075):
    // Acme's gateway stays as the seed set it.
    const { api: rootApi, page: rootPage } = await rootSession(browser, page, testInfo);
    try {
      const company = (
        await rootApi.all<{ id: string; key?: string | null }>('/api/companies')
      ).find((entry) => entry.key === spareCompany.key);
      if (!company) throw new Error(`The stack declares no company ${spareCompany.key}`);
      await openPage(rootPage, `/c/${company.id}/models`, 'Models and spend');
      const setup = rootPage.getByTestId('gateway-setup');
      await expect(setup).toContainText('No model gateway yet');
      await expect(setup).toContainText('every new conversation is refused');
      await expect(setup.getByTestId('save-gateway')).toHaveText('Save and test');
      await expect(rootPage.getByTestId('open-gateway')).toHaveCount(0);
      await check(rootPage, testInfo, 'models-not-set-up');
    } finally {
      await rootPage.context().close();
      await rootApi.dispose();
    }
  });

  test('runner hosts: the seeded host online, one of an old runner version, one never connected @serial', async ({
    page,
    appPath,
    api,
    apiPath,
    seed,
  }, testInfo) => {
    const admin = await api('admin');
    const suffix = unique(testInfo);
    const oldName = `old-${suffix}`;
    const spareName = `spare-${suffix}`;
    const oldRunner = new ScriptedRunner(urls.server, '0.1.4');
    const made: string[] = [];
    try {
      await openPage(page, appPath('/runner-hosts'), 'Systems');
      await expect(online(page, seed.runnerHost.name)).toBeVisible();
      await expect(page.getByTestId('none-takes-turns')).toHaveCount(0);

      // Add a company host: its token is shown once, in the first of a company host's commands.
      await page.getByTestId('open-register-host').click();
      const dialog = page.getByRole('dialog', { name: 'Add a runner host' });
      await dialog.getByLabel('Name').fill(oldName);
      await check(page, testInfo, 'runner-host-add', { dialog: true });
      await dialog.getByTestId('register-runner-host').click();
      const setUp = page.getByRole('dialog', { name: `Set up ${oldName}` });
      const login = setUp.getByText('tinfirm-runner-host login --server');
      const token = (await login.textContent())!.trim().split(' ').at(-1)!;
      expect(token).toMatch(/^tfr_/);
      await expect(setUp.getByTestId('token-once')).toContainText('Copy this before you leave');
      await expect(setUp.locator('ol')).not.toContainText('credential add');
      await check(page, testInfo, 'runner-host-token', { dialog: true });
      await setUp.getByTestId('runner-host-done').click();
      await expect(setUp).toHaveCount(0);
      const old = hostRow(page, oldName);
      await expect(old.getByTestId('host-state')).toHaveText('Offline');
      await expect(old.getByTestId('host-note')).toContainText('not connected yet');
      made.push(oldName);

      // A runner of an old version connects with it: online, its version shown, and nothing
      // refused for it: compatibility is the protocol, never the version (ADR-0109).
      await oldRunner.connect(token);
      await page.reload();
      await expect(online(page, oldName)).toBeVisible();
      await openHost(page, oldName);
      await expect(page.getByTestId('host-state')).toHaveText('Online');
      await expect(page.getByTestId('host-kind')).toContainText('version 0.1.4');
      await check(page, testInfo, 'runner-host');

      // A host that never connected keeps its number of runs until it does.
      const spare = await admin.post(apiPath('/runner-hosts'), {
        name: spareName,
        scope: 'COMPANY',
      });
      made.push(spareName);
      await page.goto(appPath('/runner-hosts'));
      await check(page, testInfo, 'runner-hosts');
      await openHost(page, spareName);
      await page.getByLabel(`Runs at a time on ${spareName}`).selectOption('3');
      await expect(page.getByTestId('host-pending')).toHaveText(
        `${spareName} applies the change when it connects.`,
      );
      const hosts = await admin.all(apiPath('/runner-hosts'));
      expect(hosts.find((h: { id: string }) => h.id === spare.runnerHost.id)).toMatchObject({
        desiredMaxConcurrentRuns: 3,
        configPending: true,
      });
      await check(page, testInfo, 'runner-host-pending');

      // Remove both through their pages.
      oldRunner.disconnect();
      for (const name of [spareName, oldName]) {
        await page.goto(appPath('/runner-hosts'));
        await openHost(page, name);
        await page.getByTestId('host-remove').click();
        const confirm = page.getByRole('alertdialog', { name: `Remove ${name}?` });
        await confirm.getByTestId('confirm-remove-host').click();
        await expect(confirm).toBeHidden();
        await expect(page.getByRole('heading', { level: 1, name: 'Systems' })).toBeVisible();
        await expect(hostRow(page, name)).toHaveCount(0);
        made.splice(made.indexOf(name), 1);
      }
    } finally {
      oldRunner.disconnect();
      for (const host of await admin.all<{ id: string; name: string }>(apiPath('/runner-hosts'))) {
        if (made.includes(host.name)) await admin.delete(apiPath(`/runner-hosts/${host.id}`));
      }
    }
  });

  test('runner hosts: a host that runs a turn cannot be removed @serial', async ({
    page,
    appPath,
    api,
    apiPath,
    seed,
    startConversation,
    runner,
  }, testInfo) => {
    const { run } = await startConversation('alice', `Hold a turn [e2e:hold] ${unique(testInfo)}`);
    try {
      const admin = await api('admin');
      const seeded = (await admin.all(apiPath('/runner-hosts'))).find(
        (h: { id: string }) => h.id === seed.runnerHost.id,
      );
      // Asserted before the click: a host that runs nothing would be removed for good.
      expect(seeded.activeRuns).toBeGreaterThan(0);

      await openPage(page, appPath('/runner-hosts'), 'Systems');
      await openHost(page, seed.runnerHost.name);
      await expect(page.getByTestId('host-slots')).toContainText('runs at work now');
      await page.getByTestId('host-remove').click();
      const confirm = page.getByRole('alertdialog', { name: `Remove ${seed.runnerHost.name}?` });
      await expect(confirm).toContainText(
        'at work on it. Cancel them or wait for them to finish, then remove it.',
      );
      await expect(confirm.getByTestId('confirm-remove-host')).toBeDisabled();
      await check(page, testInfo, 'runner-host-busy', { dialog: true });
      await confirm.getByRole('button', { name: 'Cancel' }).click();
      await expect(page.getByTestId('host-state')).toHaveText('Online');
    } finally {
      await runner.finish(run.runId, { summary: 'Done.' });
    }
  });

  test('people: four roles, the only owner, accounts, a group’s members', async ({
    page,
    pageAs,
    appPath,
    api,
    apiPath,
    seed,
  }, testInfo) => {
    const suffix = unique(testInfo);
    const rootApi = await Api.login(urls.server, root.email, root.password);
    const admin = await api('admin');
    const email = `erin-${suffix}@acme.test`;
    let erinId: string | null = null;
    const groupName = `QA ${suffix}`;
    const row = (of: string) => page.getByTestId(`member-${of}`);
    const openMember = async (of: string, name: string) => {
      await openPage(page, appPath('/members'), 'People');
      await row(of).getByRole('link').click();
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    };
    try {
      await openPage(page, appPath('/members'), 'People');
      for (const person of Object.values(seed.people)) {
        await expect(row(person.email)).toBeVisible();
      }
      // A calm row: one link, no role select and no icon buttons.
      await expect(row(seed.people.owner.email).getByRole('button')).toHaveCount(0);
      await expect(row(seed.people.owner.email).getByRole('link')).toHaveCount(1);
      await expect(row(seed.people.alice.email)).toContainText('1 account');
      await expect(row(seed.people.carol.email)).toContainText('No account yet');
      await check(page, testInfo, 'members');

      // The only owner keeps the role: nothing opens the roles, and the page says why.
      await openMember(seed.people.owner.email, seed.people.owner.displayName);
      await expect(page.getByTestId('member-role')).toContainText(
        'The only owner: make someone else one first',
      );
      await page.getByTestId('member-role').click();
      await expect(page.getByTestId('role-panel')).toHaveCount(0);

      // A member's accounts: which system and its status, never more.
      await openMember(seed.people.alice.email, seed.people.alice.displayName);
      const aliceGithub = page.getByTestId('member-account-GitHub');
      await expect(aliceGithub).toContainText('Connected');
      await expect(aliceGithub).not.toContainText('alice@');
      await check(page, testInfo, 'member');

      // The owner reads the same guard, and the server agrees: the only owner keeps the role.
      const owner = await pageAs('owner');
      await openPage(
        owner,
        appPath(`/members/${seed.people.owner.id}`),
        seed.people.owner.displayName,
      );
      await expect(owner.getByTestId('member-role')).toContainText('The only owner');
      const refused = await (
        await api('owner')
      ).raw('PATCH', apiPath(`/members/${seed.people.owner.id}`), { role: 'ADMIN' });
      expect(refused.status()).toBe(409);
      expect((await refused.json()).code).toBe('LAST_OWNER');

      // Add a member, change the role, remove them.
      const erin = await rootApi.post('/api/admin/users', {
        email,
        displayName: `Erin ${suffix}`,
        password: seed.password,
        instanceAdmin: false,
      });
      erinId = erin.id;
      await openPage(page, appPath('/members'), 'People');
      await page.getByTestId('add-member').click();
      const add = page.getByTestId('add-member-panel');
      await add.getByLabel('Email').fill(email);
      await add.getByRole('button', { name: 'Add as a member' }).click();
      await expect(add).toBeHidden();
      await row(email).getByRole('link').click();
      await page.getByTestId('member-role').click();
      const roles = page.getByTestId('role-panel');
      await expect(roles.getByRole('radio')).toHaveCount(4);
      // Only an owner makes an owner.
      await expect(roles.getByTestId('role-card-OWNER').getByRole('radio')).toBeDisabled();
      // Picking a role only selects it, and says what changes; the button makes it so.
      await roles.getByTestId('role-card-ADMIN').click();
      await expect(roles.getByTestId('role-lines')).toBeVisible();
      await check(page, testInfo, 'member-role', { dialog: true });
      await roles.getByTestId('save-role').click();
      await expect(roles).toBeHidden();
      await expect
        .poll(
          async () =>
            (await admin.all(apiPath('/members'))).find(
              (m: { userId: string }) => m.userId === erinId,
            )?.role,
        )
        .toBe('ADMIN');
      await page.getByTestId('member-actions').click();
      await page.getByTestId('remove').click();
      await page.getByTestId('remove-member-panel').getByTestId('confirm-remove').click();
      // Removing a member opens the list of what they left (W7); back to the members.
      await expect(
        page.getByRole('heading', { level: 1, name: `Erin ${suffix} left` }),
      ).toBeVisible();
      await openPage(page, appPath('/members'), 'People');
      await expect(row(email)).toHaveCount(0);

      // Groups: Analysts with its people and what it may use.
      await page.getByTestId('place-tabs').getByRole('link', { name: 'Groups' }).click();
      await expect(page).toHaveURL(/\/groups$/);
      const group = (name: string) => page.locator(`li[data-group="${name}"]`);
      await expect(group('Analysts')).toContainText('2 credentials');
      await check(page, testInfo, 'groups');
      await group('Analysts').getByRole('link').click();
      await expect(page.getByRole('heading', { level: 1, name: 'Analysts' })).toBeVisible();
      await expect(page.locator('[data-person]')).toContainText(['Alice Analyst', 'Carol Clerk']);
      // What it may use stands beside its people, or behind a tab on a phone.
      const mayUse = page.getByRole('tab', { name: /May use/ });
      if (await mayUse.isVisible()) await mayUse.click();
      await expect(page.getByRole('link', { name: /GitHub, svc-dev/ })).toBeVisible();
      await expect(page.getByRole('link', { name: /Jira, svc-dev/ })).toBeVisible();
      await expect(page.getByRole('link', { name: 'svc-dev', exact: true })).toBeVisible();
      await check(page, testInfo, 'group');

      // A group created with a person, then deleted.
      await openPage(page, appPath('/groups'), 'People');
      await page.getByTestId('new-group').click();
      const create = page.getByTestId('group-form-panel');
      await create.getByLabel('Name', { exact: true }).fill(groupName);
      await create.getByRole('checkbox', { name: /Dave Developer/ }).check();
      await create.getByTestId('save-group').click();
      await expect(page.getByRole('heading', { level: 1, name: groupName })).toBeVisible();
      await expect(page.locator('[data-person]')).toContainText(['Dave Developer']);
      await page.getByTestId('group-actions').click();
      await page.getByTestId('delete').click();
      await page.getByTestId('confirm-delete-group').click();
      await expect(page).toHaveURL(/\/groups$/);
      await expect(group(groupName)).toHaveCount(0);
    } finally {
      if (erinId) {
        const left = (await admin.all(apiPath('/members'))).some(
          (m: { userId: string }) => m.userId === erinId,
        );
        if (left) await admin.delete(apiPath(`/members/${erinId}`));
      }
      for (const group of await admin.all<{ id: string; name: string }>(apiPath('/groups'))) {
        if (group.name === groupName) await admin.delete(apiPath(`/groups/${group.id}`));
      }
      await rootApi.dispose();
    }
  });

  test('settings: members’ own MCP servers switch off and on, and sign-in shows the providers and SCIM @serial', async ({
    page,
    appPath,
    api,
    apiPath,
  }, testInfo) => {
    const admin = await api('admin');
    try {
      await openPage(page, appPath('/settings'), 'Settings');
      const sections = page.getByRole('navigation', { name: 'Sections of the settings' });
      const members = sections.getByRole('link', { name: /What members may use/ });
      await expect(members).toContainText('Their own MCP servers');
      await check(page, testInfo, 'settings');
      await members.click();
      await expect(
        page.getByRole('heading', { level: 1, name: 'What members may use' }),
      ).toBeVisible();
      const toggle = page.getByRole('switch', { name: 'Members’ own MCP servers' });
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      // Turning it off asks first, and the question says what off does.
      await toggle.click();
      const question = page.getByRole('alertdialog');
      await expect(question).toContainText('The servers members added stay');
      await question.getByRole('button', { name: 'Turn off' }).click();
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
      // The switch shows the choice at once; the server has it when the save returns.
      await expect
        .poll(async () => (await admin.get(apiPath('/system-settings'))).personalMcpServers)
        .toBe(false);
      await check(page, testInfo, 'settings-members');
      await expect(toggle).toBeEnabled();
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-checked', 'true');

      // A phone opens a section over the list, and leads back to it; a wide screen has both.
      const back = async () => {
        if (!(await sections.isVisible())) await page.getByTestId('page-back').click();
      };
      // How people sign in is the deployment's configuration (ADR-0075): Sign-in shows the company's providers
      // read-only (ADR-0086), and leads to SCIM (ADR-0087), which this deployment does not allow for the company.
      await back();
      await sections.getByRole('link', { name: /Sign-in/ }).click();
      await expect(page.getByTestId('sign-in-no-providers')).toBeVisible();
      await check(page, testInfo, 'settings-sign-in');
      await page.getByTestId('scim').click();
      await expect(page.getByTestId('scim-not-enabled')).toContainText('companies[].scim.enabled');
      await check(page, testInfo, 'settings-scim');
    } finally {
      await admin.put(apiPath('/system-settings'), { personalMcpServers: true });
    }
  });

  test('settings: an admin says which AI apps are shown confidential conversations @serial', async ({
    page,
    appPath,
    api,
    apiPath,
  }, testInfo) => {
    const admin = await api('admin');
    const policy = async () => admin.get(apiPath('/ai-apps/policy'));
    const app = 'https://claude.example/oauth/client.json';
    try {
      await page.goto(appPath('/settings/ai-apps'));
      const setting = page.getByTestId('ai-apps');
      await expect(setting.getByRole('radio', { name: 'No app' })).toBeChecked();
      await setting.getByRole('radio', { name: 'Only apps you choose' }).check();
      const save = page.getByTestId('ai-apps-save');
      await expect(save).toBeDisabled();
      await setting.getByTestId('ai-app-new').click();
      const panel = page.getByTestId('ai-app-panel');
      await panel.getByLabel('Its address').fill(app);
      await panel.getByTestId('ai-app-add').click();
      await expect(panel).toBeHidden();
      await setting.getByRole('checkbox', { name: /Personal access tokens/ }).check();
      await expect(setting.getByRole('checkbox', { name: /claude\.example/ })).toBeChecked();
      await check(page, testInfo, 'settings-ai-apps');
      await save.click();
      await expect(save).toBeHidden();
      expect(await policy()).toMatchObject({ shown: 'CHOSEN', restrictedToo: false });
      expect(
        (await policy()).apps
          .filter((a: { chosen: boolean }) => a.chosen)
          .map((a: { clientId: string }) => a.clientId),
      ).toEqual([app, 'personal-access-tokens']);
    } finally {
      await admin.put(apiPath('/ai-apps/policy'), {
        shown: 'NONE',
        version: (await policy()).version,
      });
    }
  });

  test('the audit log: filtered by what happened, then by an entry’s person', async ({
    page,
    appPath,
    seed,
  }, testInfo) => {
    await openPage(page, appPath('/audit?action=runner_host.'), 'Security');
    const chips = page.getByTestId('filter-chip');
    await expect(chips).toHaveText(['Runner hosts']);
    const rows = page.getByTestId('audit-event');
    await expect(rows.first()).toBeVisible();
    for (const row of await rows.all()) {
      await expect(row).toHaveAttribute('data-action', /^runner_host\./);
    }
    await check(page, testInfo, 'audit-filtered');

    // An entry's person as a filter, on top of what happened: Adam registered the seeded host (others register hosts
    // of their own, so the newest registration may be someone else's).
    const registered = page.locator('[data-action="runner_host.registered"]');
    await registered
      .filter({ hasText: seed.people.admin.displayName })
      .first()
      .getByRole('button')
      .click();
    const entry = page.getByTestId('audit-entry');
    await expect(entry).toContainText('runner_host.registered');
    await check(page, testInfo, 'audit-entry');
    await entry
      .getByTestId('quick-filter')
      .filter({ hasText: `By ${seed.people.admin.displayName}` })
      .click();
    await expect(entry).toBeHidden();
    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- built from the test's own values, never input
    await expect(page).toHaveURL(new RegExp(`actorId=${seed.people.admin.id}`));
    // Who acted stands beside the search on a computer, and is a filter in use on a phone.
    if (testInfo.project.use.isMobile) {
      await expect(chips).toHaveText(['Runner hosts', `By ${seed.people.admin.displayName}`]);
    } else {
      await expect(page.getByLabel('Who', { exact: true })).toHaveValue(
        `USER:${seed.people.admin.id}`,
      );
    }
    await expect(rows.first()).toContainText(seed.people.admin.displayName);
    // The server names the target: the seeded host by its name.
    await expect(registered.filter({ hasText: seed.runnerHost.name })).not.toHaveCount(0);

    // Everything about a person: what they did, what was done to them, what names them.
    await page.getByTestId('open-filters').click();
    const filters = page.getByTestId('audit-filters');
    await filters.getByTestId('filters-clear').click();
    await expect(page).toHaveURL(/\/audit$/);
    await filters.getByText('More', { exact: true }).click();
    await filters.getByLabel('About', { exact: true }).selectOption(seed.people.admin.principalId);
    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- built from the test's own values, never input
    await expect(page).toHaveURL(new RegExp(`principalId=${seed.people.admin.principalId}`));
    await check(page, testInfo, 'audit-filters');
    await filters.getByTestId('filters-show').click();
    await expect(chips).toHaveText([`About ${seed.people.admin.displayName}`]);
    // With what happened too: the specs before this one may have written more than a page of entries about Adam since.
    const search = page.getByRole('combobox', { name: 'Search what happened' });
    await search.fill('member.added');
    await search.press('Enter');
    await expect(chips).toHaveCount(2);
    await expect(page.locator('[data-action="member.added"]').first()).toContainText(
      seed.people.admin.displayName,
    );

    // A filter that matches nothing says so, and clears.
    await search.fill('nothing.at.all');
    await search.press('Enter');
    await expect(page.getByTestId('audit-empty')).toContainText('No entry matches');
    await page
      .getByTestId('audit-empty')
      .getByRole('button', { name: 'Clear the filters' })
      .click();
    await expect(chips).toHaveCount(0);
    await expect(rows.first()).toBeVisible();
  });
});
