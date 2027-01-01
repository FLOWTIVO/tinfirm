import type { Page, TestInfo } from '@playwright/test';
import type { Api, Body } from '../harness/api';
import {
  expect,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  type RunnerRun,
  type SeedState,
  shoot,
  test,
} from '../fixtures';
import { addEditorSystem, chooseToolMode, editorSystem, openEditorSection } from '../agent-pages';
import { company } from '../harness/config';

/**
 * W3, agents (the plan §4.3, §4.4 and §8; ADR-0146): the list with the agent beside it, its page with its access and
 * one's own settings, the editor with what a save widens, and the version to accept, against the real server. The agents a test makes are its own, and are
 * deleted when it ends; the settings it changes go back to the seed's, which name a model: a budget pays for nothing
 * else (`MODEL_REQUIRED`).
 */

/**
 * Deletes the live agents of these names, as the admin: the test's own, and what an earlier, failed run left. A run
 * that the runner has just finished may still count as active for a moment (409 AGENT_HAS_ACTIVE_RUNS), so a refused
 * delete is tried again for a few seconds.
 */
async function deleteAgents(admin: Api, path: (suffix: string) => string, names: string[]) {
  const agents: { id: string; name: string }[] = await admin.all(path('/agents'));
  for (const agent of agents.filter((a) => names.includes(a.name))) {
    for (let attempt = 1; ; attempt++) {
      try {
        await admin.delete(path(`/agents/${agent.id}`));
        break;
      } catch (error) {
        if (attempt >= 20) {
          console.warn(`Could not delete the agent ${agent.name}: ${String(error)}`);
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
  }
}

/** Opens a system of the agent's access, or its network hosts: on a phone only the first stands open. */
async function openGroup(page: Page, group: string): Promise<void> {
  const fold = page.locator(`[data-group="${group}"]`).getByRole('button').first();
  if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click();
}

/** Starts a conversation of Alice's with the agent; answers the run the runner took. */
async function aliceTalksTo(
  alice: Api,
  path: (suffix: string) => string,
  agentId: string,
  awaitRun: (filter: { conversationId: string }) => Promise<RunnerRun>,
): Promise<RunnerRun> {
  const conversation: Body = await alice.post(path('/conversations'), {
    agentId,
    message: 'Summarise SHOP-1 [e2e:hold]',
  });
  return awaitRun({ conversationId: conversation.id });
}

/** Whether a run lists the Jira comment tool as one that waits for an approval. */
function commentAsks(run: RunnerRun): boolean {
  const tool = run.tools.find((t) => t.name === 'jira_comment');
  expect(tool, `the run lists ${run.tools.map((t) => t.name).join(', ')}`).toBeDefined();
  return /approval/i.test(tool!.description);
}

/**
 * A review screenshot of the whole page as it lays out at its full height, so that the sidebar, the sticky save bar
 * and the section index sit where a reader sees them rather than where the last scroll left them.
 */
async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  if (!process.env['E2E_SCREENSHOTS']) return;
  const viewport = page.viewportSize()!;
  await page.evaluate(() => window.scrollTo(0, 0));
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: viewport.width, height: Math.max(height, viewport.height) });
  await page.evaluate(() => document.fonts.ready);
  await shoot(page, testInfo, 'w3', name);
  await page.setViewportSize(viewport);
}

function analysts(seed: SeedState): string {
  return seed.groups['Analysts'];
}

test.describe('W3: agents', { tag: '@app' }, () => {
  test(
    'create an agent and share it with a group',
    { tag: '@phone' },
    async ({ adminPage, alicePage, bobPage, api, apiPath, appPath, seed }, testInfo) => {
      const name = `Release notes ${testInfo.project.name}`;
      const admin = await api('admin');
      await deleteAgents(admin, apiPath, [name]);
      try {
        const page = adminPage;
        await page.goto(appPath('/agents/new'));
        await expect(page.getByRole('heading', { level: 1, name: 'New agent' })).toBeVisible();
        await expect(page.getByRole('navigation', { name: 'Sections of the agent' })).toBeVisible();

        await openEditorSection(page, 'who');
        await page.getByLabel('Name', { exact: true }).fill(name);
        await page
          .getByLabel(/^Description/)
          .and(page.getByRole('textbox'))
          .fill('Reads the merged changes in Jira and GitHub and drafts the release notes.');

        // Jira, filled as the server fills it: its reads run, its writes ask.
        await openEditorSection(page, 'reach');
        const jira = await addEditorSystem(page, seed.systems.jira.id);
        const mode = (tool: string) =>
          jira.locator(`[data-tool="${tool}"]`).getByTestId('tool-choice');
        await expect(mode('get')).toHaveText('Allowed');
        await expect(mode('comment')).toHaveText('Asks first');
        await expectNoAxeViolations(page, testInfo);
        await capture(page, testInfo, 'agent-editor-system');

        // GitHub, for acme/shop with writes.
        await openEditorSection(page, 'reach');
        const github = await addEditorSystem(page, seed.systems.github.id);
        const shop = github.locator(`[data-repository="${seed.repository.id}"]`);
        await shop.getByRole('checkbox').check();
        await shop.getByRole('combobox').selectOption('WRITE');

        const sharing = await openEditorSection(page, 'sharing');
        await sharing
          .locator(`[data-group="${analysts(seed)}"]`)
          .getByRole('checkbox')
          .check();
        await expectNoAxeViolations(page, testInfo);
        if (testInfo.project.name === 'phone') await expectNoHorizontalOverflow(page);
        await capture(page, testInfo, 'agent-editor-new');

        // A new agent widens nobody's: it is made at once.
        await page.getByTestId('save-agent').click();
        await expect(page).toHaveURL(/\/agents\/[0-9a-f-]{36}$/);
        await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
        await expect(page.getByTestId('agent-version')).toContainText('Version 1');
        await expect(page.getByTestId('agent-sharing')).toContainText('Analysts');
        await page.getByTestId('tab-access').click();
        await openGroup(page, `SYSTEM:${seed.systems.github.id}`);
        await expect(page.locator(`[data-item="REPOSITORY:${seed.repository.id}"]`)).toContainText(
          'read and write',
        );

        // Alice is in Analysts: she may use it. Bob is not.
        await alicePage.goto(appPath('/agents'));
        const named = (of: Page, text: string) =>
          of.getByTestId('agent-link').filter({ has: of.getByText(text, { exact: true }) });
        await expect(named(alicePage, name)).toBeVisible();
        await bobPage.goto(appPath('/agents'));
        await expect(named(bobPage, 'Analyst')).toBeVisible();
        await expect(named(bobPage, name)).toHaveCount(0);
      } finally {
        await deleteAgents(admin, apiPath, [name]);
      }
    },
  );

  test('widen the agent; a user keeps the old version until they accept', async ({
    adminPage,
    alicePage,
    api,
    apiPath,
    appPath,
    runner,
    seed,
  }, testInfo) => {
    const name = 'Triage';
    const admin = await api('admin');
    const alice = await api('alice');
    await deleteAgents(admin, apiPath, [name]);
    try {
      const agent: Body = await admin.post(apiPath('/agents'), {
        name,
        description: 'Sorts new Jira issues and comments on what is missing.',
        instructions: 'Read new issues and say what is missing. Be brief.',
        runtimes: ['CLAUDE_CODE'],
        systems: [{ systemId: seed.systems.jira.id }],
        shareGroupIds: [analysts(seed)],
      });
      expect(agent.version).toBe(1);
      // Her settings of it name a model: her budget pays for nothing else (MODEL_REQUIRED).
      await alice.put(apiPath(`/agents/${agent.id}/settings/me`), { model: company.agent.model });

      // Alice's first use records the version she has: 1, where comments ask her first.
      const first = await aliceTalksTo(alice, apiPath, agent.id, (f) => runner.awaitRun(f));
      expect(commentAsks(first)).toBe(true);
      await runner.finish(first.runId, { summary: 'Done.' });

      // Adam lets Jira comments run; Save says what changes and what it widens, before anything is saved.
      await adminPage.goto(appPath(`/agents/${agent.id}/edit`));
      await openEditorSection(adminPage, 'reach');
      const jira = await editorSystem(adminPage, seed.systems.jira.id);
      await chooseToolMode(adminPage, jira.locator('[data-tool="comment"]'), 'ALLOW');
      await capture(adminPage, testInfo, 'agent-editor-changed');
      await adminPage.getByTestId('save-agent').click();
      const panel = adminPage.getByTestId('save-panel');
      await expect(panel.getByTestId('widening-notice')).toContainText(
        'People keep version 1 until they accept this one.',
      );
      await expect(panel.locator('[data-change]')).toHaveCount(1);
      await expect(panel.locator('[data-change]')).toContainText('Allowed');
      await expectNoAxeViolations(adminPage, testInfo);
      await capture(adminPage, testInfo, 'agent-editor-widening');
      expect((await admin.get(apiPath(`/agents/${agent.id}`))).version).toBe(1);
      await panel.getByTestId('confirm-save').click();
      await expect(adminPage).toHaveURL(appPath(`/agents/${agent.id}`));
      await expect(adminPage.getByTestId('agent-version')).toContainText('Version 2');

      // Alice's list puts it first, as one that needs her; its page leads to what it adds, and until she accepts,
      // her conversations keep version 1.
      await alicePage.goto(appPath('/agents'));
      const row = alicePage.locator('[data-group=needs]').getByTestId(`agent-${agent.id}`);
      await expect(row.getByTestId('agent-widening')).toHaveText('New version to accept');
      await capture(alicePage, testInfo, 'agents-list-widening');
      await row.getByTestId('agent-link').click();
      await expect(alicePage.getByTestId('widening-notice')).toContainText(
        'Your conversations keep version 1 until you accept it.',
      );
      await alicePage.getByTestId('review-version').click();
      const version = alicePage.getByTestId('agent-version');
      await expect(version).toContainText('Version 2 may do more than version 1.');
      await expect(version).toContainText('it needed your approval');
      await expect(alicePage.getByTestId('accept-version')).toHaveText('Accept version 2');
      await expectNoAxeViolations(alicePage, testInfo);
      await capture(alicePage, testInfo, 'agent-version-to-accept');

      const before = await aliceTalksTo(alice, apiPath, agent.id, (f) => runner.awaitRun(f));
      expect(commentAsks(before)).toBe(true);
      await runner.finish(before.runId, { summary: 'Done.' });

      await alicePage.getByTestId('accept-version').click();
      await expect(alicePage).toHaveURL(appPath(`/agents/${agent.id}`));
      await expect(alicePage.getByTestId('widening-notice')).toHaveCount(0);

      const after = await aliceTalksTo(alice, apiPath, agent.id, (f) => runner.awaitRun(f));
      expect(commentAsks(after)).toBe(false);
      await runner.finish(after.runId, { summary: 'Done.' });
    } finally {
      await deleteAgents(admin, apiPath, [name]);
    }
  });

  test(
    'the agent page says who acts and who pays when you use it',
    { tag: '@phone' },
    async ({ alicePage, appPath, seed }, testInfo) => {
      const page = alicePage;
      await page.goto(appPath('/agents'));
      const row = page.getByTestId(`agent-${seed.agent.id}`);
      await expect(row.getByRole('link', { name: 'Talk to Analyst' })).toBeVisible();
      await expectNoAxeViolations(page, testInfo);
      if (testInfo.project.name === 'phone') await expectNoHorizontalOverflow(page);
      await capture(page, testInfo, 'agents-list');

      await row.getByTestId('agent-link').click();
      await expect(page.getByRole('heading', { level: 1, name: 'Analyst' })).toBeVisible();
      await expect(page.getByTestId('edit-agent')).toHaveCount(0);
      const when = page.getByTestId('when-you-use-it');
      const acts = when.locator('[data-part=acts] li');
      await expect(acts).toContainText([
        'Jira: via Analysts, read-only',
        'GitHub: your own account',
      ]);
      await expect(when.locator('[data-part=pays]')).toContainText('Your budget');
      await expect(when.locator('[data-part=runs]')).toContainText('A company host');
      await expectNoAxeViolations(page, testInfo);
      if (testInfo.project.name === 'phone') await expectNoHorizontalOverflow(page);
      await capture(page, testInfo, 'agent-page');

      // What it may use, without how much of it is used: that is for whoever may edit it.
      await page.getByTestId('tab-access').click();
      await expect(page).toHaveURL(appPath(`/agents/${seed.agent.id}/access`));
      await openGroup(page, `SYSTEM:${seed.systems.jira.id}`);
      await expect(
        page.locator(`[data-item="TOOL:${seed.systems.jira.id}:comment"] [data-mode]`),
      ).toHaveText('Asks you');
      await expect(page.getByTestId('access-review-state')).toHaveCount(0);
      await expectNoAxeViolations(page, testInfo);
      if (testInfo.project.name === 'phone') await expectNoHorizontalOverflow(page);
      await capture(page, testInfo, 'agent-access');
    },
  );

  test(
    // @serial: it changes Alice's settings of the seeded agent, which every test of hers reads.
    'settings per agent narrow and never widen @serial',
    { tag: '@phone' },
    async ({ alicePage, api, apiPath, appPath, seed }, testInfo) => {
      const page = alicePage;
      const alice = await api('alice');
      const settingsPath = apiPath(`/agents/${seed.agent.id}/settings/me`);
      // The seed's settings: stored, with the model alone (SettingsService.put: absent fields take their defaults).
      const seeded = { model: company.agent.model };
      await alice.put(settingsPath, seeded);
      try {
        await page.goto(appPath(`/agents/${seed.agent.id}/settings`));
        await expect(page.getByTestId('tab-settings')).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByTestId('defaults-note')).toHaveCount(0);
        const row = (part: string) => page.locator(`[data-section=${part}]`);
        await expect(row('systems')).toContainText('As the agent says');
        await expectNoAxeViolations(page, testInfo);
        if (testInfo.project.name === 'phone') await expectNoHorizontalOverflow(page);
        await capture(page, testInfo, 'agent-settings');
        await row('model').click();
        await expect(page.locator('select[id$="-model"]')).toHaveValue(company.agent.model);
        if (testInfo.project.name === 'phone') await page.keyboard.press('Escape');

        // Jira's comment asks: the settings offer that, two approvers or off; never "Allowed".
        await row('systems').click();
        const jira = page.locator(`[data-system="${seed.systems.jira.id}"]`);
        const expandJira = page.getByTestId(`system-expand-${seed.systems.jira.id}`);
        if ((await expandJira.getAttribute('aria-expanded')) !== 'true') await expandJira.click();
        await expect(expandJira).toHaveAttribute('aria-expanded', 'true');
        const comment = jira.locator('[data-tool=comment]');
        await expect(comment).toHaveAttribute('data-agent-mode', 'ASK');
        await expect(comment.locator('option')).toHaveText(['Asks first', 'Two approvers', 'Off']);
        // Jira's get runs: the reader may make it ask.
        const get = jira.locator('[data-tool=get]');
        await expect(get).toHaveAttribute('data-agent-mode', 'ALLOW');
        await expect(get.getByTestId('narrowed')).toHaveCount(0);

        // Narrow: GitHub off for Alice, and a read that asks.
        await page
          .getByTestId(`system-switch-${seed.systems.github.id}`)
          .getByRole('switch')
          .click();
        await expect(page.locator(`[data-system="${seed.systems.github.id}"]`)).toContainText(
          'Off for your conversations',
        );
        await get.getByRole('combobox').selectOption('ASK');
        await expect(get.getByTestId('narrowed')).toContainText('asks for you');
        await expect(get).toHaveAttribute('data-choice', 'ASK');
        await expectNoAxeViolations(page, testInfo);
        if (testInfo.project.name === 'phone') await expectNoHorizontalOverflow(page);
        await capture(page, testInfo, 'agent-settings-systems');
        await page.getByTestId('save-settings').click();
        await expect(row('systems')).toContainText('GitHub is off, “Get an issue” asks first');
        const saved = await alice.get(settingsPath);
        expect(saved.systemsOff).toEqual([seed.systems.github.id]);
        expect(saved.toolModes).toEqual([
          { systemId: seed.systems.jira.id, tool: 'get', mode: 'ASK', twoApprovers: false },
        ]);

        // Back to the defaults, once confirmed: GitHub and the tool as the agent says. The stored settings stay,
        // with the version accepted (SettingsService.reset), and the model goes back to none, which a budget does
        // not pay for.
        await page.getByTestId('reset-settings').click();
        await expect(page.getByTestId('reset-dialog')).toContainText(
          'The version you accepted stays.',
        );
        await page.getByTestId('confirm-reset').click();
        await expect(page.getByTestId('reset-dialog')).toHaveCount(0);
        await expect(row('systems')).toContainText('As the agent says');
        await expect(row('model')).toContainText('The runtime’s default');
        const reset = await alice.get(settingsPath);
        expect(reset.systemsOff).toEqual([]);
        expect(reset.toolModes).toEqual([]);
        expect(reset.model ?? null).toBeNull();
        if (testInfo.project.name === 'phone') await expectNoHorizontalOverflow(page);
      } finally {
        await alice.put(settingsPath, seeded).catch(() => undefined);
      }
    },
  );
  test(
    'an editor reviews what an agent can reach: its use, a removal and "Mark as reviewed" (ADR-0128)',
    { tag: '@phone' },
    async ({ adminPage, api, apiPath, appPath, seed }, testInfo) => {
      const name = `Access review ${testInfo.project.name}`;
      const admin = await api('admin');
      await deleteAgents(admin, apiPath, [name]);
      try {
        const agent: Body = await admin.post(apiPath('/agents'), {
          name,
          runtimes: ['CLAUDE_CODE'],
        });
        const agentPath = apiPath(`/agents/${agent.id}`);
        await admin.put(`${agentPath}/systems`, {
          systems: [
            {
              systemId: seed.systems.jira.id,
              tools: [
                { name: 'get', mode: 'ALLOW' },
                { name: 'comment', mode: 'ASK' },
              ],
            },
            { systemId: seed.systems.github.id, tools: [] },
          ],
        });
        await admin.put(`${agentPath}/repositories`, {
          repositories: [{ repositoryId: seed.repository.id, access: 'WRITE' }],
        });
        await admin.put(`${agentPath}/hosts`, { hosts: [{ host: 'registry.npmjs.org' }] });

        const page = adminPage;
        await page.goto(appPath(`/agents/${agent.id}/access`));
        // A new agent used nothing: its tools are marked, and what the audit log does not record says so.
        await expect(page.getByTestId('access-review-summary')).toContainText(
          '2 of 2 tools never used',
        );
        await expect(page.getByTestId('access-review-state')).toContainText('Never reviewed.');
        // Each system holds its tools and repositories; on a phone the first stands open.
        await openGroup(page, `SYSTEM:${seed.systems.jira.id}`);
        await openGroup(page, `SYSTEM:${seed.systems.github.id}`);
        await openGroup(page, 'HOSTS');
        // A repository with writes that was never pushed to is not called unused: its reads are not recorded.
        const shop = page.locator(`[data-item="REPOSITORY:${seed.repository.id}"]`);
        await expect(shop).toContainText('never pushed to, its reads are not recorded');
        const comment = page.locator(`[data-item="TOOL:${seed.systems.jira.id}:comment"]`);
        await expect(comment).toContainText('never used');
        await expect(page.locator('[data-item="HOST:registry.npmjs.org"]')).toContainText(
          'its use is not recorded',
        );
        // A system is removed whole from under its rows.
        await expect(page.locator(`[data-remove="SYSTEM:${seed.systems.jira.id}"]`)).toContainText(
          'Remove all of Jira',
        );
        await expectNoAxeViolations(page, testInfo);
        if (testInfo.project.name === 'phone') await expectNoHorizontalOverflow(page);
        await capture(page, testInfo, 'access-review');
        await shoot(page, testInfo, 'w3', 'access-review', { dark: true });

        // Remove asks first and says which triggers use the agent: none here.
        await comment.getByRole('button', { name: /^Remove/ }).click();
        const dialog = page.getByRole('alertdialog');
        await expect(dialog).toContainText('Remove “');
        await expect(dialog).toContainText('No trigger uses this agent.');
        await shoot(page, testInfo, 'w3', 'access-review-remove', { fullPage: false });
        await dialog.getByTestId('confirm-removal').click();
        await expect(comment).toHaveCount(0);
        // A narrowing: a new version, for everyone at once.
        const after: Body = await admin.get(agentPath);
        expect(after.version).toBe(agent.version + 4);
        expect(
          after.systems.find((s: Body) => s.systemId === seed.systems.jira.id).tools,
        ).toHaveLength(1);

        await page.getByTestId('mark-reviewed').click();
        await expect(page.getByTestId('access-review-state')).toContainText('Review due');
        await expect(page.getByTestId('access-review-state')).toContainText('Last reviewed');
        const reviewed: Body = await admin.get(`${agentPath}/access-review`);
        expect(reviewed.due).toBe(false);
        expect(reviewed.lastReviewedAt).toBeTruthy();
      } finally {
        await deleteAgents(admin, apiPath, [name]);
      }
    },
  );
});
