import { type Locator, type Page, request, type TestInfo } from '@playwright/test';
import { Api, type Body } from '../harness/api.ts';
import { company, password, root, urls } from '../harness/config.ts';
import { deliverWebhook } from '../harness/webhook-sender.ts';
import {
  expect,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  type SeedState,
  shoot,
  test,
} from '../fixtures';

/**
 * W5, triggers (the plan §4.5, §7's W5 row and §8; the package 4 contract, V2, V4, V9 and V14), against the real
 * server, its polls and its write-back, with the Jira stub's issues and the scripted runner. Every trigger a test
 * makes is its own, named with the project, and deleted when it ends; an account a test connects is disconnected.
 */

type Path = (suffix: string) => string;

/** Deletes the live triggers of these names, as the admin, who sees every trigger. */
async function deleteTriggers(admin: Api, path: Path, names: string[]): Promise<void> {
  const triggers: { id: string; name: string }[] = await admin.all(path('/triggers'));
  for (const t of triggers.filter((entry) => names.includes(entry.name))) {
    await admin.delete(path(`/triggers/${t.id}`)).catch(() => undefined);
  }
}

/** Deletes the live agents of these names, as the admin, trying again while a run still counts as active. */
async function deleteAgents(admin: Api, path: Path, names: string[]): Promise<void> {
  const agents: { id: string; name: string }[] = await admin.all(path('/agents'));
  for (const agent of agents.filter((a) => names.includes(a.name))) {
    for (let attempt = 1; attempt <= 20; attempt++) {
      try {
        await admin.delete(path(`/agents/${agent.id}`));
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
  }
}

/** Connects a person's own Jira account by its token (the stubs know `jira-token-<name>`). */
async function connectJira(api: Api, path: Path, seed: SeedState, token: string): Promise<void> {
  await api.put(path(`/me/accounts/${seed.systems.jira.id}/token`), { token });
}

async function disconnectJira(api: Api, path: Path, seed: SeedState): Promise<void> {
  await api.delete(path(`/me/accounts/${seed.systems.jira.id}`)).catch(() => undefined);
}

/** Polls until `read` answers something, or fails after `timeoutMs`. */
async function eventually<T>(
  what: string,
  read: () => Promise<T | undefined | null | false>,
  timeoutMs = 60_000,
): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/**
 * Axe after an action: once the toast has faded in (its entering animation lowers the contrast axe measures for a
 * moment). The page's endless animations (spinners, the working dot) never settle, so this waits for a fixed time.
 */
async function axeWhenStill(page: Page, testInfo: TestInfo): Promise<void> {
  await page.waitForTimeout(800);
  await expectNoAxeViolations(page, testInfo);
}

/** A review screenshot of the whole page, once its fonts are in (`shoot` captures it at its full height). */
async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await shoot(page, testInfo, 'w5', name);
}

/**
 * Opens a section of the editor from its index, which stands beside the section on a wide screen; on a phone a
 * section is a screen of its own, and the arrow leads back to the index.
 */
async function openSection(page: Page, name: string): Promise<void> {
  const row = page
    .getByTestId('section-index')
    .getByRole('button')
    .filter({
      has: page.getByText(name, { exact: true }),
    });
  const back = page.getByRole('link', { name: 'Back to the sections' });
  // The editor first: until it has loaded, neither shows.
  await expect(row.or(back).first()).toBeVisible();
  if (!(await row.isVisible())) await back.click();
  await row.click();
  await expect(page.getByRole('region', { name, exact: true })).toBeVisible();
}

/** Back to the editor's index, where its name and the check before a save are on a phone. */
async function openIndex(page: Page): Promise<void> {
  const back = page.getByRole('link', { name: 'Back to the sections' });
  if (await back.isVisible()) await back.click();
  await expect(page.locator('#trigger-name')).toBeVisible();
}

/** What the editor says before a save: beside the form where there is room, else behind "Check". */
async function beforeSaving(page: Page): Promise<void> {
  await openIndex(page);
  const check = page.getByTestId('check');
  if (await check.isVisible()) await check.click();
  await expect(page.getByTestId('preview-sentence')).toBeVisible();
}

/** Saves the new trigger from wherever the editor stands, and answers its id from its page's address. */
async function save(page: Page): Promise<string> {
  const checked = page.getByTestId('save-checked');
  const button = (await checked.isVisible()) ? checked : page.getByTestId('save-trigger');
  await expect(button).toBeEnabled();
  await button.click();
  await expect(page).toHaveURL(/\/triggers\/[0-9a-f-]{36}$/);
  return page.url().split('/').pop()!;
}

/** Ticks what fires it, on the panel the events open, and an event's value where it takes one. */
async function chooseEvent(page: Page, event: string, value?: string): Promise<void> {
  await page.getByTestId('add-event').click();
  const panel = page.getByTestId('events-panel');
  const option = panel.locator(`#trigger-on-${event}`);
  await option.check();
  if (value) {
    await panel.locator(`#trigger-event-value-${event}`).fill(value);
    await panel.locator(`#trigger-event-value-${event}`).press('Enter');
  }
  // The others it came with are taken out: one of them is left on a new trigger.
  const checked = panel.locator('input[id^="trigger-on-"]:checked');
  for (const id of await checked.evaluateAll((inputs) => inputs.map((input) => input.id))) {
    if (id !== `trigger-on-${event}`) await panel.locator(`#${id}`).uncheck();
  }
  await panel.getByTestId('events-done').click();
  await expect(panel).toBeHidden();
}

/** The editor's instruction, in its Markdown source. */
async function fillInstruction(page: Page, instruction: string): Promise<void> {
  await openSection(page, 'The agent does');
  await page
    .locator('#trigger-instruction')
    .locator('xpath=ancestor::app-markdown-editor')
    .getByTestId('editor-mode-markdown')
    .click();
  // The source's textarea: for a moment the rich editor, hidden now, still carries the id too.
  await page.locator('textarea#trigger-instruction').fill(instruction);
}

/** The editor's rule: a name, Jira, the events and the project SHOP; then the instruction. */
async function fillRule(
  page: Page,
  seed: SeedState,
  name: string,
  event: string,
  instruction: string,
): Promise<void> {
  await openIndex(page);
  await page.locator('#trigger-name').fill(name);
  await openSection(page, 'When');
  await page.locator('#trigger-system').selectOption(seed.systems.jira.id);
  await chooseEvent(page, event);
  await page.locator('#trigger-scope').fill('SHOP');
  await fillInstruction(page, instruction);
}

/** Picks "Use the accounts of" a principal, in "Acts as and pays". */
async function choose(page: Page, principalId: string): Promise<void> {
  await openSection(page, 'Acts as and pays');
  await page.locator(`[data-choice="${principalId}"] input[type=radio]`).check();
}

/**
 * Picks the seed's model in "Narrowed for its runs": a budget pays only for a model the gateway serves, and the
 * preview refuses the trigger without one (`MODEL_REQUIRED`, openapi `AgentSettingsRequest.model`).
 */
async function chooseModel(page: Page): Promise<void> {
  await openSection(page, 'Narrowed for its runs');
  await page.locator('[data-part="model"]').click();
  const panel = page.getByTestId('settings-panel');
  await panel.locator('[data-field="model"] select').selectOption(company.agent.model);
  await panel.getByTestId('settings-done').click();
  await expect(panel).toBeHidden();
}

/** A tool of the trigger's runs, on the panel of "Systems and tools", which stays open. */
async function settingsTool(page: Page, systemId: string, tool: string): Promise<Locator> {
  await openSection(page, 'Narrowed for its runs');
  await page.locator('[data-part="systems"]').click();
  const row = page.locator(`[data-system="${systemId}"] [data-tool="${tool}"]`);
  // Folded at first, or as it was left.
  const expand = page.getByTestId(`system-expand-${systemId}`);
  await expect(expand).toBeVisible();
  if ((await expand.getAttribute('aria-expanded')) !== 'true') await expand.click();
  return row;
}

/** Fills the form of a new system that is read every 30 seconds, adds it, and answers its id. */
async function addSystem(
  page: Page,
  testInfo: TestInfo,
  shot: string,
  fields: { name: string; address: string; url: string },
): Promise<string> {
  const form = page.getByTestId('new-system-form');
  await form.getByLabel(fields.address).fill(fields.url);
  await form.getByLabel('Name', { exact: true }).fill(fields.name);
  await form.getByTestId('more-settings').getByRole('button').first().click();
  await form.getByLabel('Check for changes every').selectOption('30');
  await axeWhenStill(page, testInfo);
  await capture(page, testInfo, shot);
  await page.getByTestId('system-save').click();
  await expect(page.getByRole('heading', { level: 1, name: fields.name })).toBeVisible();
  return page.url().split('/').pop()!.split('?')[0];
}

/** Pauses the open trigger: a button where there is room, else a line of its three dots. */
async function choosePause(page: Page): Promise<void> {
  const pause = page.getByTestId('pause-trigger');
  if (!(await pause.isVisible())) await page.getByTestId('trigger-actions').click();
  await pause.click();
}

test.describe('W5: triggers', { tag: '@app' }, () => {
  test(
    'V14: the editor holds Save until “I understand” while anyone may drive it as you @serial',
    { tag: '@phone' },
    async ({ alicePage, api, apiPath, appPath, seed }, testInfo) => {
      const name = `Answer mentions ${testInfo.project.name}`;
      const agentName = `Commenter ${testInfo.project.name}`;
      const admin = await api('admin');
      const alice = await api('alice');
      await deleteTriggers(admin, apiPath, [name]);
      await deleteAgents(admin, apiPath, [agentName]);
      // An agent whose Jira comment runs without asking, shared with everyone.
      const agent: Body = await admin.post(apiPath('/agents'), {
        name: agentName,
        description: 'Answers on Jira.',
        instructions: 'Answer the question in a comment.',
        runtimes: ['CLAUDE_CODE'],
        systems: [
          {
            systemId: seed.systems.jira.id,
            tools: [
              { name: 'get', mode: 'ALLOW' },
              { name: 'comment', mode: 'ALLOW', chosenForEffect: 'WRITE' },
            ],
          },
        ],
        repositories: [],
        shareGroupIds: [seed.groups['Everyone']],
      });
      await connectJira(alice, apiPath, seed, 'jira-token-alice');
      try {
        const page = alicePage;
        await page.goto(appPath(`/triggers/new?agentId=${agent.id}`));
        await expect(page.getByRole('heading', { level: 1, name: 'New trigger' })).toBeVisible();
        // First what starts it, each way with what it is.
        await axeWhenStill(page, testInfo);
        if (testInfo.project.name === 'phone') await expectNoHorizontalOverflow(page);
        await capture(page, testInfo, 'new-trigger');
        await page.locator('[data-source="TRACKER"]').click();
        await fillRule(page, seed, name, 'MENTIONED', 'Answer the question asked of you.');
        await openSection(page, 'The agent does');
        await expect(page.getByTestId('editor-agent')).toContainText(agentName);

        // Anyone who may comment can mention it: svc-dev comes first, and every write asks.
        await openSection(page, 'Acts as and pays');
        await expect(
          page.locator(`[data-choice="${seed.serviceIdentity.id}"] input`),
        ).toBeChecked();
        await chooseModel(page);
        await expect(page.getByTestId('ask-prefilled')).toBeVisible();

        // Alice picks her own accounts and lets the comment run as the agent says.
        await choose(page, seed.people.alice.principalId);
        const comment = await settingsTool(page, seed.systems.jira.id, 'comment');
        await comment.getByRole('combobox').selectOption({ label: 'Allowed' });
        await page.getByTestId('settings-done').click();
        // The section says that it needs the reader, and the warning says who may drive it with what.
        await openSection(page, 'Acts as and pays');
        await expect(page.getByTestId('save-status')).toContainText(
          'Confirm that anyone can drive this agent',
        );
        // Save answers by opening what holds it.
        await page.getByTestId('save-trigger').click();
        const warning = page.getByRole('dialog', { name: 'Anyone can drive this agent' });
        await expect(warning).toContainText('can drive');
        await expect(warning.getByTestId('open-writes')).toContainText('as you');
        await axeWhenStill(page, testInfo);
        if (testInfo.project.name === 'phone') await expectNoHorizontalOverflow(page);
        await shoot(page, testInfo, 'w5', 'editor-open-events', { fullPage: false });
        await warning.getByTestId('open-done').click();

        // The server refuses to save it without the acknowledgement too (V14).
        const refused = await alice.raw('POST', apiPath('/triggers'), {
          name,
          source: 'TRACKER',
          systemId: seed.systems.jira.id,
          events: [{ event: 'MENTIONED' }],
          subject: 'ISSUE',
          scope: 'SHOP',
          conditions: [],
          repeat: 'EVERY_TIME',
          agentId: agent.id,
          agentVersion: agent.version,
          instruction: 'Answer the question asked of you.',
          settings: { model: company.agent.model },
          accounts: [
            {
              systemId: seed.systems.jira.id,
              accountId: await jiraAccountOf(alice, apiPath, seed),
            },
          ],
          payerPrincipalId: seed.people.alice.principalId,
        });
        expect(refused.status()).toBe(400);
        expect((await refused.json()).code).toBe('OPEN_EVENTS_NOT_ACKNOWLEDGED');

        // The warning's one way out is every write asking (D2: a service account is none, so it offers no
        // "use svc-dev instead"); svc-dev's accounts are chosen in Acts as and pays as any other.
        await choose(page, seed.serviceIdentity.id);
        await page.locator('#trigger-open').click();
        await warning.getByTestId('ask-every-write').click();
        await expect(warning).toContainText('Every write asks the team first');
        await warning.getByTestId('open-done').click();
        await save(page);
        await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
        await page.getByTestId('tab-accounts').click();
        const acts = page.locator('[data-part=accounts], app-trigger-accounts-tab').first();
        await expect(acts).toContainText('svc-dev');
        await expect(page.getByTestId('trigger-pays')).toContainText('svc-dev’s budget');
      } finally {
        await deleteTriggers(admin, apiPath, [name]);
        await deleteAgents(admin, apiPath, [agentName]);
        await disconnectJira(alice, apiPath, seed);
      }
    },
  );

  test(
    'the list and a trigger’s page read on a phone',
    { tag: '@phone' },
    async ({ alicePage, api, apiPath, appPath, seed }, testInfo) => {
      const name = `Weekly digest ${testInfo.project.name}`;
      const admin = await api('admin');
      const alice = await api('alice');
      await deleteTriggers(admin, apiPath, [name]);
      const agentVersion = (await alice.get(apiPath(`/agents/${seed.agent.id}`))).version;
      const created: Body = await alice.post(apiPath('/triggers'), {
        name,
        source: 'SCHEDULE',
        schedule: { cron: '0 9 * * 1', zone: 'Europe/Prague', overlap: 'SKIP', catchUp: 'NONE' },
        agentId: seed.agent.id,
        agentVersion,
        instruction: 'Write the weekly digest of what changed in SHOP.',
        settings: { model: company.agent.model },
        accounts: [
          { systemId: seed.systems.jira.id, accountId: seed.serviceIdentity.accounts.jira },
        ],
        payerPrincipalId: seed.serviceIdentity.id,
        teamGroupId: seed.groups['Analysts'],
        results: { comment: false, review: true, onSuccess: [], onFailure: [] },
      });
      try {
        const page = alicePage;
        await page.goto(appPath('/triggers'));
        const row = page.getByTestId(`trigger-${created.id}`);
        await expect(row).toContainText('Analyst');
        await expect(row).toContainText('Alice');
        await axeWhenStill(page, testInfo);
        if (testInfo.project.name === 'phone') await expectNoHorizontalOverflow(page);
        if (testInfo.project.name === 'phone') await capture(page, testInfo, 'triggers-list');

        await row.getByTestId('trigger-link').click();
        await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
        await expect(page.getByTestId('firings-empty')).toBeVisible();
        await expect(page.getByTestId('next-firing')).toBeVisible();
        await capture(page, testInfo, 'trigger-schedule');
        await page.getByTestId('tab-rule').click();
        await expect(page.getByTestId('rule-when')).toContainText('Every Monday at 09:00');
        await axeWhenStill(page, testInfo);
        if (testInfo.project.name === 'phone') await expectNoHorizontalOverflow(page);
        await capture(page, testInfo, 'trigger-rule');
        await page.getByTestId('rule-results').getByRole('button').click();
        const results = page.getByTestId('rule-results-panel');
        await expect(results.locator('#trigger-page-review')).toBeChecked();
        await page.keyboard.press('Escape');
        await expect(results).toBeHidden();
        await page.getByTestId('tab-firings').click();

        // Paused by its team's member, and the page says so.
        await choosePause(page);
        await page.getByTestId('confirm-pause').click();
        await expect(page.getByTestId('paused-notice')).toContainText('Paused: Paused by hand');
        await axeWhenStill(page, testInfo);
        if (testInfo.project.name === 'phone') await expectNoHorizontalOverflow(page);
        await capture(page, testInfo, 'trigger-paused');
        await page.getByTestId('resume-trigger').click();
        await expect(page.getByTestId('paused-notice')).toHaveCount(0);
      } finally {
        await deleteTriggers(admin, apiPath, [name]);
      }
    },
  );

  test('a webhook trigger fires on a signed delivery its events and conditions match', async ({
    alicePage,
    api,
    apiPath,
    appPath,
    runner,
    seed,
  }, testInfo) => {
    const name = `Ops incidents ${testInfo.project.name}`;
    const systemName = `Ops hooks ${testInfo.project.name}`;
    const admin = await api('admin');
    const alice = await api('alice');
    const systems: { id: string; name: string }[] = await admin.all(apiPath('/systems'));
    for (const old of systems.filter((x) => x.name === systemName)) {
      await admin.delete(apiPath(`/systems/${old.id}`)).catch(() => undefined);
    }
    const system: Body = await admin.post(apiPath('/systems'), {
      name: systemName,
      kind: 'WEBHOOK',
      webhook: {
        scheme: 'STANDARD',
        mapping: { event: '/action', subjectKey: '/issue/key', subjectTitle: '/issue/title' },
      },
    });
    const secret: string = system.webhook.secret;
    try {
      const page = alicePage;
      await page.goto(appPath(`/triggers/new?agentId=${seed.agent.id}&source=TRACKER`));
      await page.locator('#trigger-name').fill(name);
      // "It starts when" may change until it is saved: its panel offers each way with its detail.
      await page.locator('#trigger-source').click();
      await page.getByTestId('source-panel').locator('[data-source="WEBHOOK"]').click();
      await expect(page.locator('#trigger-source')).toContainText('webhook');
      await page.locator('#trigger-system').selectOption(system.id);
      await page.locator('#trigger-webhook-events').fill('opened');
      await page.locator('#trigger-webhook-events').press('Enter');
      await page.getByTestId('add-webhook-condition').click();
      await page.locator('#trigger-wc-pointer-0').fill('/issue/severity');
      await page.locator('#trigger-wc-values-0').fill('high');
      await axeWhenStill(page, testInfo);
      await capture(page, testInfo, 'editor-webhook');
      await fillInstruction(page, 'Open the incident and say what you see.');
      await choose(page, seed.serviceIdentity.id);
      await chooseModel(page);
      await beforeSaving(page);
      const triggerId = await save(page);
      await page.getByTestId('tab-rule').click();
      await expect(page.getByTestId('rule-when')).toContainText('opened');
      await page.getByTestId('tab-firings').click();
      await expect(page.getByTestId('run-now')).toHaveCount(0);

      // A low-severity incident is left out by the condition; a high one fires.
      const tag = Date.now() % 100_000;
      const low = {
        action: 'opened',
        issue: { key: `OPS-${tag}`, title: 'Slow page', severity: 'low' },
      };
      const high = {
        action: 'opened',
        issue: { key: `OPS-${tag + 1}`, title: 'Disk full', severity: 'high' },
      };
      expect((await deliverWebhook(urls.server, system.id, secret, low)).status).toBeLessThan(300);
      expect((await deliverWebhook(urls.server, system.id, secret, high)).status).toBeLessThan(300);
      const firing: Body = await eventually('the webhook’s firing', async () =>
        ((await alice.get(apiPath(`/triggers/${triggerId}/firings`))).items as Body[]).find(
          (f) => f.subjectKey === `OPS-${tag + 1}`,
        ),
      );
      expect(firing).toMatchObject({ event: 'DELIVERED', outcome: 'STARTED' });
      const firings: Body[] = (await alice.get(apiPath(`/triggers/${triggerId}/firings`))).items;
      expect(firings.some((f) => f.subjectKey === `OPS-${tag}`)).toBe(false);
      const run = await runner.awaitRun({ conversationId: firing.conversationId });
      expect(run.prompt).toContain('Open the incident and say what you see.');

      await page.reload();
      await expect(page.locator(`[data-firing="${firing.id}"]`)).toContainText(`OPS-${tag + 1}`);
      await axeWhenStill(page, testInfo);
      await capture(page, testInfo, 'trigger-webhook');

      // Its conversation: the delivery's text as an EXTERNAL message without an author, and where it started.
      await page.goto(appPath(`/conversations/${firing.conversationId}`));
      await expect(page.getByTestId('place-notice')).toContainText(
        `Started by ${name} on a webhook’s delivery from ${systemName} about OPS-${tag + 1}.`,
      );
      const delivered = page.locator('[data-testid=thread] [data-testid=external-message]');
      await expect(delivered.getByTestId('external-author')).toHaveText(systemName);
      await expect(delivered).toContainText(`a delivery of opened about OPS-${tag + 1}`);
      await expect(page.getByTestId('composer-input')).toBeVisible();
      await axeWhenStill(page, testInfo);
      await capture(page, testInfo, 'conversation-webhook');
    } finally {
      await deleteTriggers(admin, apiPath, [name]);
      await admin.delete(apiPath(`/systems/${system.id}`)).catch(() => undefined);
    }
  });

  test(
    'its team reviews a result on the conversation page before it is written to the issue',
    { tag: '@phone' },
    async ({ alicePage, api, apiPath, appPath, runner, stubs, seed }, testInfo) => {
      const name = `Review briefs ${testInfo.project.name}`;
      const admin = await api('admin');
      const alice = await api('alice');
      await deleteTriggers(admin, apiPath, [name]);
      const agentVersion = (await alice.get(apiPath(`/agents/${seed.agent.id}`))).version;
      const created: Body = await alice.post(apiPath('/triggers'), {
        name,
        source: 'TRACKER',
        systemId: seed.systems.jira.id,
        events: [{ event: 'ASSIGNED' }],
        scope: 'SHOP',
        agentId: seed.agent.id,
        agentVersion,
        instruction: 'Prepare the issue: write a brief as a comment.',
        settings: { model: company.agent.model },
        accounts: [
          { systemId: seed.systems.jira.id, accountId: seed.serviceIdentity.accounts.jira },
        ],
        payerPrincipalId: seed.serviceIdentity.id,
        teamGroupId: seed.groups['Analysts'],
        results: { comment: true, review: true, onSuccess: [], onFailure: [] },
      });
      try {
        await alice.post(apiPath(`/triggers/${created.id}/run`), { subjectKey: 'SHOP-2' });
        const firing: Body = await eventually('the firing', async () =>
          ((await alice.get(apiPath(`/triggers/${created.id}/firings`))).items as Body[]).find(
            (f) => f.conversationId,
          ),
        );
        const run = await runner.awaitRun({ conversationId: firing.conversationId });

        // Alice, of Analysts, has the page open while the agent works: the conversation's stream brings the
        // review in without a reload.
        const page = alicePage;
        await page.goto(appPath(`/conversations/${firing.conversationId}`));
        await expect(page.getByTestId('place-notice')).toContainText(
          `Started by ${name} on SHOP-2.`,
        );
        await expect(page.getByTestId('conversation-state')).toHaveText('Working');
        const summary = `The brief of SHOP-2 (${testInfo.project.name} ${Date.now().toString(36)}).`;
        await runner.finish(run.runId, { summary });

        // Nothing is written before its team approves: the card says exactly what will be.
        const card = page.locator('[data-testid=turn] app-result-review-card');
        await expect(card).toContainText('review it before it is written');
        await expect(card.getByTestId('review-writes')).toContainText('What will be written');
        await expect(card.getByTestId('review-writes')).toContainText(summary);
        await expect(
          card.getByRole('link', { name: 'Link SHOP-2 to this conversation in Tinfirm' }),
        ).toBeVisible();
        await expect(card.getByTestId('review-writes')).not.toContainText('http');
        // Each write is its own item, under what it is.
        await expect(card.getByTestId('write-label')).toHaveText([
          'A comment on SHOP-2',
          'A link on SHOP-2',
        ]);
        await expect(page.getByTestId('conversation-state')).toHaveText(
          'Waits for Analysts · Review',
        );
        await expect(page.getByTestId('conversation-state')).toHaveAttribute('data-tone', 'human');
        // Tinfirm's note of the review says the same as the card: one line while the card is open.
        const folded = page.getByTestId('system-folded');
        await expect(folded).toHaveText(
          /Tinfirm asked for a review before writing; see the card above\.\s*Show/,
        );
        const note = page
          .locator('[data-author=SYSTEM]')
          .filter({ hasText: 'Review the result before Tinfirm writes it' });
        expect(
          (await stubs.jiraIssue('SHOP-2')).comments.some((c) => c.body.includes(summary)),
        ).toBe(false);
        await axeWhenStill(page, testInfo);
        if (testInfo.project.name === 'phone') await expectNoHorizontalOverflow(page);
        await capture(page, testInfo, 'conversation-review');
        // "Show" unfolds it, its link by its words, not the raw address.
        await folded.getByTestId('system-show').click();
        await expect(note).toContainText(summary);
        await expect(
          note.getByRole('link', { name: 'Link SHOP-2 to this conversation in Tinfirm' }),
        ).toBeVisible();
        await expect(note).not.toContainText('http');
        await page.reload();

        await card.getByTestId('approve-result').click();
        await expect(card.getByTestId('review-outcome')).toContainText('Approved');
        // Decided: the note shows in full.
        await expect(page.getByTestId('system-folded')).toHaveCount(0);
        await expect(
          page
            .locator('[data-author=SYSTEM]')
            .filter({ hasText: 'Review the result before Tinfirm writes it' }),
        ).toContainText(summary);
        const written = await eventually('the write-back', async () =>
          (await stubs.jiraIssue('SHOP-2')).comments.find((c) => c.body.includes(summary)),
        );
        expect(written.author).toBe('svc-dev');
      } finally {
        await deleteTriggers(admin, apiPath, [name]);
      }
    },
  );

  test('V2: a trigger on svc-dev’s accounts fires, writes back as svc-dev, and only its team sees it', async ({
    alicePage,
    pageAs,
    api,
    apiPath,
    appPath,
    runner,
    stubs,
    seed,
  }, testInfo) => {
    const name = `Prepare assigned ${testInfo.project.name}`;
    const admin = await api('admin');
    const alice = await api('alice');
    await deleteTriggers(admin, apiPath, [name]);
    try {
      const page = alicePage;
      await page.goto(appPath(`/triggers/new?agentId=${seed.agent.id}&source=TRACKER`));
      await fillRule(
        page,
        seed,
        name,
        'ASSIGNED',
        'Prepare the issue: write a brief as a comment.',
      );
      await choose(page, seed.serviceIdentity.id);
      await chooseModel(page);
      await openSection(page, 'Team and results');
      await page.locator('#trigger-team').selectOption(seed.groups['Analysts']);
      await axeWhenStill(page, testInfo);
      await capture(page, testInfo, 'editor-new');
      await beforeSaving(page);
      await expect(page.getByTestId('who-acts-who-pays')).toContainText(
        'Jira: svc-dev with svc-dev',
      );
      await expect(page.getByTestId('who-acts-who-pays')).toContainText('svc-dev’s budget');
      await axeWhenStill(page, testInfo);
      await shoot(page, testInfo, 'w5', 'editor-check', { fullPage: false });
      const triggerId = await save(page);

      // Run now on SHOP-2, found by the trigger's own account.
      await page.getByTestId('run-now').click();
      const dialog = page.getByTestId('run-now-dialog');
      await dialog.locator('[data-subject="SHOP-2"]').click();
      await dialog.getByTestId('confirm-run-now').click();
      await expect(page.getByTestId('run-now-result')).toContainText(
        'Run now on SHOP-2: Started a conversation',
      );
      const firing: Body = (await alice.get(apiPath(`/triggers/${triggerId}/firings`))).items[0];
      expect(firing.outcome).toBe('STARTED');

      // Its run: the trigger's instruction, paid by svc-dev through the relay; Jira as svc-dev.
      const run = await runner.awaitRun({ conversationId: firing.conversationId });
      expect(run.prompt).toContain('Prepare the issue: write a brief as a comment.');
      expect(run.modelAccess).not.toBeNull();
      await stubs.clearCalls();
      await runner.tool(run.runId, { tool: 'jira_get', arguments: { key: 'SHOP-2' } });
      const read = (await stubs.calls('jira')).find((c) =>
        c.path.startsWith('/rest/api/2/issue/SHOP-2'),
      );
      expect(read?.identity).toBe('svc-dev');

      // The result goes back to the issue as svc-dev, labelled as the agent's.
      await runner.finish(run.runId, { summary: `SHOP-2 is ready (${testInfo.project.name}).` });
      const written = await eventually('the write-back', async () =>
        (await stubs.jiraIssue('SHOP-2')).comments.find((c) =>
          c.body.includes(`SHOP-2 is ready (${testInfo.project.name}).`),
        ),
      );
      expect(written.author).toBe('svc-dev');
      expect(written.body).toContain('Analyst (Tinfirm agent):');

      await page.reload();
      await expect(page.locator(`[data-firing="${firing.id}"]`)).toContainText('Run now');
      await axeWhenStill(page, testInfo);
      await capture(page, testInfo, 'trigger-page');

      // Carol is in Analysts, its team: she sees it and may run and pause it, not edit it.
      const carol = await pageAs('carol');
      await carol.goto(appPath(`/triggers/${triggerId}`));
      await expect(carol.getByRole('heading', { level: 1, name })).toBeVisible();
      await expect(carol.getByTestId('run-now')).toBeVisible();
      await carol.getByTestId('trigger-actions').click();
      await expect(carol.getByTestId('pause-trigger')).toBeVisible();
      await expect(carol.getByTestId('edit-trigger')).toHaveCount(0);
      // Dave is not: the trigger does not exist for him (T15).
      const dave = await pageAs('dave');
      await dave.goto(appPath(`/triggers/${triggerId}`));
      await expect(dave.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
      await dave.goto(appPath('/triggers'));
      await expect(dave.getByRole('link', { name, exact: true })).toHaveCount(0);
    } finally {
      await deleteTriggers(admin, apiPath, [name]);
    }
  });

  test('shadow mode: a trigger works on a live issue, writes nothing, and its proposals are marked (ADR-0126)', async ({
    alicePage,
    pageAs,
    api,
    apiPath,
    appPath,
    runner,
    stubs,
    seed,
  }, testInfo) => {
    const name = `Shadow prepare ${testInfo.project.name}`;
    const said = `Shadow brief (${testInfo.project.name})`;
    const admin = await api('admin');
    const alice = await api('alice');
    await deleteTriggers(admin, apiPath, [name]);
    try {
      const page = alicePage;
      await page.goto(appPath(`/triggers/new?agentId=${seed.agent.id}&source=TRACKER`));
      await fillRule(
        page,
        seed,
        name,
        'ASSIGNED',
        'Prepare the issue: write a brief as a comment.',
      );
      await choose(page, seed.serviceIdentity.id);
      await chooseModel(page);
      await openSection(page, 'Team and results');
      await page.locator('#trigger-team').selectOption(seed.groups['Analysts']);
      // A new trigger may start in shadow mode: nothing is written outside Tinfirm.
      await page.getByText('Start in shadow mode', { exact: true }).click();
      await expect(page.locator('#trigger-shadow')).toBeChecked();
      await axeWhenStill(page, testInfo);
      await capture(page, testInfo, 'shadow-editor');
      const triggerId = await save(page);
      await expect(page.getByTestId('trigger-shadow').first()).toContainText('Shadow mode');
      await expect(page.getByTestId('trigger-shadow-text')).toContainText('writes nothing outside');

      // It fires on a live issue and its agent works as usual.
      await page.getByTestId('run-now').click();
      const dialog = page.getByTestId('run-now-dialog');
      await dialog.locator('[data-subject="SHOP-2"]').click();
      await dialog.getByTestId('confirm-run-now').click();
      await expect(page.getByTestId('run-now-result')).toContainText('Started a conversation');
      const firing: Body = (await alice.get(apiPath(`/triggers/${triggerId}/firings`))).items[0];
      const run = await runner.awaitRun({ conversationId: firing.conversationId });
      await stubs.clearCalls();
      // A read runs, with the trigger's account.
      await runner.tool(run.runId, { tool: 'jira_get', arguments: { key: 'SHOP-2' } });
      expect(
        (await stubs.calls('jira')).some((c) => c.path.startsWith('/rest/api/2/issue/SHOP-2')),
      ).toBe(true);
      // A write, which asks before each call elsewhere: no approval, no call, a plain answer.
      const held = await runner.tool(run.runId, {
        tool: 'jira_comment',
        arguments: { key: 'SHOP-2', body: said },
      });
      expect(held.status).toBe('DONE');
      expect(JSON.stringify(held.payload)).toContain('was NOT carried out');
      await runner.finish(run.runId, { summary: `${said}: done.` });

      // The tool call and the trigger's result are its proposals; the issue has neither.
      const listed = await eventually('the proposals', async () => {
        const body: Body = await alice.get(
          apiPath(`/conversations/${firing.conversationId}/proposals`),
        );
        return body.proposals.length >= 2 ? body : null;
      });
      expect(listed.proposals[0].origin).toBe('TOOL');
      expect(listed.proposals[0].arguments.body).toBe(said);
      expect(listed.proposals.some((p: Body) => p.origin === 'WRITE_BACK')).toBe(true);
      expect((await stubs.jiraIssue('SHOP-2')).comments.some((c) => c.body.includes(said))).toBe(
        false,
      );
      const decisions: Body = await alice.get(apiPath('/decisions?open=true&limit=100'));
      expect(decisions.items.some((d: Body) => d.conversationId === firing.conversationId)).toBe(
        false,
      );

      // The conversation's page: marked Shadow, its proposals beside what people did, and the marks.
      await page.goto(appPath(`/conversations/${firing.conversationId}`));
      const panel = page.getByTestId('conversation-proposals');
      await expect(panel).toBeVisible();
      await expect(page.getByTestId('shadow-badge').first()).toBeVisible();
      await expect(panel.getByTestId('proposal').first()).toContainText(said);
      await expect(panel.getByTestId('proposal-account').first()).toContainText('Not carried out');
      await expectNoHorizontalOverflow(page);
      await axeWhenStill(page, testInfo);
      await capture(page, testInfo, 'shadow-conversation');
      await shoot(page, testInfo, 'w5', 'shadow-conversation', { dark: true });
      await page.emulateMedia({ colorScheme: 'light' });
      // At a phone's width the two lists follow each other, and nothing overflows.
      const desktop = page.viewportSize()!;
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(panel.getByTestId('proposal').first()).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await capture(page, testInfo, 'shadow-conversation-390');
      await page.setViewportSize(desktop);
      const matches = panel.getByTestId('mark-matches').first();
      await matches.click();
      await expect(matches).toHaveAttribute('aria-pressed', 'true');
      await page.goto(appPath('/conversations'));
      await expect(page.getByTestId('shadow-badge').first()).toBeVisible();

      // The trigger's page: its record. Its team reads it and cannot leave shadow mode.
      await page.goto(appPath(`/triggers/${triggerId}`));
      await expect(page.getByTestId('trigger-shadow-matched')).toContainText('1 of 1');
      await axeWhenStill(page, testInfo);
      await capture(page, testInfo, 'shadow-trigger');
      const carol = await pageAs('carol');
      await carol.goto(appPath(`/triggers/${triggerId}`));
      await expect(carol.getByTestId('shadow-author-only')).toBeVisible();
      await expect(carol.getByTestId('leave-shadow')).toHaveCount(0);

      // Only its author leaves shadow mode, after a second press.
      await page.getByTestId('leave-shadow').click();
      await expect(page.getByTestId('leave-shadow-confirm')).toContainText('write for real');
      await page.getByTestId('leave-shadow-confirmed').click();
      await expect(page.getByTestId('leave-shadow')).toHaveCount(0);
      await expect(page.getByTestId('trigger-shadow')).toHaveCount(0);
      expect((await alice.get<Body>(apiPath(`/triggers/${triggerId}`))).shadow).toBe(false);
    } finally {
      await deleteTriggers(admin, apiPath, [name]);
    }
  });

  test('Linear: a system added in the browser fires on a status and comments its result (ADR-0137)', async ({
    adminPage,
    alicePage,
    api,
    apiPath,
    appPath,
    runner,
    stubs,
    seed,
  }, testInfo) => {
    test.setTimeout(240_000);
    const tag = `w5${testInfo.project.name[0]}${Date.now().toString(36).slice(-5)}`;
    const workspace = `e2e-${tag}`;
    const name = `Linear ${tag}`;
    const agentName = `Linear worker ${tag}`;
    const admin = await api('admin');
    const alice = await api('alice');
    let page = adminPage;
    let systemId: string | null = null;
    try {
      // An admin adds the workspace and stores an API key on it, which the service account may use.
      await page.goto(appPath('/systems/new'));
      await page.getByRole('button', { name: 'Linear', exact: true }).click();
      systemId = await addSystem(page, testInfo, 'linear-add', {
        name,
        address: 'Workspace URL',
        url: `${urls.stubs}/${workspace}`,
      });
      const credential: Body = await admin.post(apiPath(`/systems/${systemId}/credentials`), {
        name: 'Tinfirm bot',
        token: `lin_api_e2e_${tag}_tinfirm`,
      });
      expect(credential.login).toBe('tinfirm');
      await admin.put(
        apiPath(
          `/systems/${systemId}/credentials/${credential.id}/service-accounts/${seed.serviceIdentity.id}`,
        ),
        { access: 'WRITE' },
      );
      await page.reload();
      await axeWhenStill(page, testInfo);
      await capture(page, testInfo, 'linear-system');

      // An agent with Linear's tools, whose comment and transition run without asking.
      const agent: Body = await admin.post(apiPath('/agents'), {
        name: agentName,
        description: 'Works on Linear issues.',
        instructions: 'Do what the issue asks.',
        runtimes: ['CLAUDE_CODE'],
        systems: [
          {
            systemId,
            tools: [
              { name: 'get', mode: 'ALLOW' },
              { name: 'comment', mode: 'ALLOW', chosenForEffect: 'WRITE' },
            ],
          },
        ],
        repositories: [],
        shareGroupIds: [seed.groups['Everyone']],
      });

      // Alice, who may use the service account, writes the rule in Linear's own words.
      page = alicePage;
      await page.goto(appPath(`/triggers/new?agentId=${agent.id}&source=TRACKER`));
      await page.locator('#trigger-name').fill(name);
      await openSection(page, 'When');
      await page.locator('#trigger-system').selectOption(systemId);
      await chooseEvent(page, 'STATUS_ENTERED', 'In Progress');
      await page.locator('#trigger-scope').fill('ENG');
      await axeWhenStill(page, testInfo);
      await capture(page, testInfo, 'linear-trigger-when');
      await fillInstruction(page, 'Do what the issue asks and say what you did.');
      await choose(page, seed.serviceIdentity.id);
      await chooseModel(page);
      await openSection(page, 'Team and results');
      await page.getByRole('button', { name: /^When it succeeds/ }).click();
      const then = page.getByTestId('panel-onSuccess');
      await then.getByTestId('add-onSuccess').click();
      await then.locator('#trigger-onSuccess-0').selectOption('TRANSITION');
      await then.locator('#trigger-onSuccess-value-0').fill('In Review');
      await then.getByRole('button', { name: 'Done' }).click();
      await capture(page, testInfo, 'linear-trigger-results');
      const triggerId = await save(page);

      // Someone writes an issue at Linear and, once a poll has read it, starts it: that fires.
      await stubs.putLinearIssue(workspace, {
        key: 'ENG-7',
        title: 'Checkout shows the wrong total',
      });
      await eventually(
        'the poll of ENG-7',
        async () => (await stubs.linearIssue(workspace, 'ENG-7')).polled,
        90_000,
      );
      await stubs.putLinearIssue(workspace, { key: 'ENG-7', status: 'In Progress' });
      const firing: Body = await eventually(
        'the firing on ENG-7',
        async () =>
          ((await alice.get(apiPath(`/triggers/${triggerId}/firings`))).items as Body[]).find(
            (f) => f.subjectKey === 'ENG-7',
          ),
        90_000,
      );
      expect(firing).toMatchObject({ event: 'STATUS_ENTERED', outcome: 'STARTED' });

      // Its run reads the issue through Tinfirm, and its result is a comment of the bot.
      const run = await runner.awaitRun({ conversationId: firing.conversationId });
      const handle: string = (await admin.get<Body>(apiPath(`/systems/${systemId}`))).handle;
      const read = await runner.tool(run.runId, {
        tool: `${handle.replaceAll('-', '_')}_get`,
        arguments: { key: 'ENG-7' },
      });
      expect(JSON.stringify(read.payload)).toContain('Checkout shows the wrong total');
      await runner.finish(run.runId, { summary: 'The total is right again.' });
      const written = await eventually('the write-back', async () =>
        (await stubs.linearIssue(workspace, 'ENG-7')).comments.find((c) =>
          c.body.includes('The total is right again.'),
        ),
      );
      expect(written.author).toBe('tinfirm');
      await eventually(
        'the new status',
        async () => (await stubs.linearIssue(workspace, 'ENG-7')).status === 'In Review',
      );
      expect(written.body).toContain(`${agentName} (Tinfirm agent):`);
      await page.reload();
      await expect(page.locator(`[data-firing="${firing.id}"]`)).toContainText('ENG-7');
      await axeWhenStill(page, testInfo);
      await capture(page, testInfo, 'linear-trigger-page');
    } finally {
      await deleteTriggers(admin, apiPath, [name]);
      await deleteAgents(admin, apiPath, [agentName]);
      if (systemId) await admin.delete(apiPath(`/systems/${systemId}`)).catch(() => undefined);
    }
  });

  for (const edition of [
    // Cloud names an account by its display name, Data Center by its user name.
    {
      kind: 'Cloud',
      url: 'API URL',
      path: '/2.0',
      repository: 'acme/shop',
      login: 'Tinfirm',
    },
    {
      kind: 'Data Center',
      url: 'Base URL',
      path: '',
      repository: 'SHOP/web',
      login: 'tinfirm',
    },
  ]) {
    test(`Bitbucket ${edition.kind}: a system added in the browser fires on a review asked of its account (ADR-0141)`, async ({
      adminPage,
      alicePage,
      api,
      apiPath,
      appPath,
      runner,
      stubs,
      seed,
    }, testInfo) => {
      test.setTimeout(240_000);
      const slug = edition.kind.toLowerCase().replace(' ', '-');
      const tag = `${slug[0]}${testInfo.project.name[0]}${Date.now().toString(36).slice(-5)}`;
      const site = `e2e-${tag}`;
      const name = `Bitbucket ${tag}`;
      const agentName = `Bitbucket reviewer ${tag}`;
      const { repository } = edition;
      const admin = await api('admin');
      const alice = await api('alice');
      let page = adminPage;
      let systemId: string | null = null;
      try {
        // An admin adds the site and stores a token on it, which the service account may use.
        await page.goto(appPath('/systems/new'));
        await page.getByRole('button', { name: 'Bitbucket', exact: true }).click();
        if (edition.kind === 'Data Center') {
          await page.getByText('Our own server', { exact: true }).click();
        }
        systemId = await addSystem(page, testInfo, `bitbucket-${slug}-add`, {
          name,
          address: edition.url,
          url: `${urls.stubs}/bitbucket/${site}${edition.path}`,
        });
        const credential: Body = await admin.post(apiPath(`/systems/${systemId}/credentials`), {
          name: 'Tinfirm bot',
          token: `bitbucket-e2e_${tag}_tinfirm`,
        });
        expect(credential.login).toBe(edition.login);
        await admin.put(
          apiPath(
            `/systems/${systemId}/credentials/${credential.id}/service-accounts/${seed.serviceIdentity.id}`,
          ),
          { access: 'WRITE' },
        );
        await page.reload();
        await axeWhenStill(page, testInfo);
        await capture(page, testInfo, `bitbucket-${slug}-system`);

        const agent: Body = await admin.post(apiPath('/agents'), {
          name: agentName,
          description: 'Reviews pull requests.',
          instructions: 'Review the pull request.',
          runtimes: ['CLAUDE_CODE'],
          systems: [{ systemId, tools: [{ name: 'get', mode: 'ALLOW' }] }],
          repositories: [],
          shareGroupIds: [seed.groups['Everyone']],
        });

        // Alice, who may use the service account, says which repository, which Bitbucket needs.
        page = alicePage;
        await page.goto(appPath(`/triggers/new?agentId=${agent.id}&source=TRACKER`));
        await page.locator('#trigger-name').fill(name);
        await openSection(page, 'When');
        await page.locator('#trigger-system').selectOption(systemId);
        await chooseEvent(page, 'ASSIGNED');
        await expect(page.locator('[data-event="ASSIGNED"]')).toContainText('asked to review');
        await page.locator('#trigger-scope').fill(repository);
        await axeWhenStill(page, testInfo);
        await capture(page, testInfo, `bitbucket-${slug}-trigger-when`);
        await fillInstruction(page, 'Review the pull request and say what you found.');
        await choose(page, seed.serviceIdentity.id);
        await chooseModel(page);
        const triggerId = await save(page);

        // Dana opens a pull request and, once a poll has read it, asks the account to review it: that fires.
        const { number } = await stubs.putBitbucketPull(site, {
          repository,
          title: 'Round the total once',
          author: 'dana',
        });
        const key = `${repository}#${number}`;
        await eventually(
          `the poll of ${key}`,
          async () => (await stubs.bitbucketPull(site, repository, number)).polled,
          90_000,
        );
        await stubs.putBitbucketPull(site, { repository, number, reviewers: ['tinfirm'] });
        const firing: Body = await eventually(
          `the firing on ${key}`,
          async () =>
            ((await alice.get(apiPath(`/triggers/${triggerId}/firings`))).items as Body[]).find(
              (f) => f.subjectKey === key,
            ),
          90_000,
        );
        expect(firing).toMatchObject({ event: 'ASSIGNED', outcome: 'STARTED' });

        // Its run reads the pull request through Tinfirm, and its result is a comment of the account.
        const run = await runner.awaitRun({ conversationId: firing.conversationId });
        const handle: string = (await admin.get<Body>(apiPath(`/systems/${systemId}`))).handle;
        const read = await runner.tool(run.runId, {
          tool: `${handle.replaceAll('-', '_')}_get`,
          arguments: { key },
        });
        expect(JSON.stringify(read.payload)).toContain('Round the total once');
        await runner.finish(run.runId, { summary: 'The total is rounded once now.' });
        const written = await eventually('the write-back', async () =>
          (await stubs.bitbucketPull(site, repository, number)).comments.find((c) =>
            c.text.includes('The total is rounded once now.'),
          ),
        );
        expect(written.author).toBe('tinfirm');
        expect(written.text).toContain(`${agentName} (Tinfirm agent):`);
        await page.reload();
        await expect(page.locator(`[data-firing="${firing.id}"]`)).toContainText(key);
        await axeWhenStill(page, testInfo);
        await capture(page, testInfo, `bitbucket-${slug}-trigger-page`);
      } finally {
        await deleteTriggers(admin, apiPath, [name]);
        await deleteAgents(admin, apiPath, [agentName]);
        if (systemId) await admin.delete(apiPath(`/systems/${systemId}`)).catch(() => undefined);
      }
    });
  }

  test('V4: Alice’s own trigger fires on what is assigned to her, with her account, and not on Bob’s @serial', async ({
    alicePage,
    bobPage,
    api,
    apiPath,
    appPath,
    runner,
    stubs,
    seed,
  }, testInfo) => {
    test.setTimeout(240_000);
    const name = `Prepare mine ${testInfo.project.name}`;
    const admin = await api('admin');
    const alice = await api('alice');
    await deleteTriggers(admin, apiPath, [name]);
    await connectJira(alice, apiPath, seed, 'jira-token-alice');
    const suffix = Date.now() % 100_000;
    const mine = `SHOP-${200_000 + suffix}`;
    const bobs = `SHOP-${300_000 + suffix}`;
    try {
      const page = alicePage;
      await page.goto(appPath(`/triggers/new?agentId=${seed.agent.id}&source=TRACKER`));
      await fillRule(page, seed, name, 'ASSIGNED', 'Prepare what is assigned to me.');
      await choose(page, seed.people.alice.principalId);
      await chooseModel(page);
      await openSection(page, 'Team and results');
      await expect(page.locator('#trigger-team')).toHaveValue('');
      await beforeSaving(page);
      await expect(page.getByTestId('who-acts-who-pays')).toContainText('Jira: your own account');
      await expect(page.getByTestId('who-acts-who-pays')).toContainText('Your budget');
      const triggerId = await save(page);

      // Someone assigns one issue to Alice and another to Bob, after the trigger was made.
      await stubs.putJiraIssue({
        key: mine,
        assignee: 'alice',
        summary: 'Checkout fails for Alice',
      });
      await stubs.putJiraIssue({ key: bobs, assignee: 'bob', summary: 'Refunds for Bob' });

      // The poll reads Jira with Alice's token and fires on hers only.
      const firing: Body = await eventually(
        'the firing on Alice’s issue',
        async () =>
          ((await alice.get(apiPath(`/triggers/${triggerId}/firings`))).items as Body[]).find(
            (f) => f.subjectKey === mine,
          ),
        150_000,
      );
      expect(firing).toMatchObject({ event: 'ASSIGNED', outcome: 'STARTED' });
      const searches = (await stubs.calls('jira')).filter((c) =>
        c.path.startsWith('/rest/api/2/search'),
      );
      expect(searches.some((c) => c.identity === 'alice')).toBe(true);
      const firings: Body[] = (await alice.get(apiPath(`/triggers/${triggerId}/firings`))).items;
      expect(firings.some((f) => f.subjectKey === bobs)).toBe(false);

      // Its run works and writes back with Alice's own account.
      const run = await runner.awaitRun({ conversationId: firing.conversationId });
      await runner.finish(run.runId, { summary: `${mine} is prepared.` });
      const written = await eventually('the write-back', async () =>
        (await stubs.jiraIssue(mine)).comments.find((c) => c.body.includes(`${mine} is prepared.`)),
      );
      expect(written.author).toBe('alice');

      await page.goto(appPath('/triggers'));
      await expect(page.getByTestId(`trigger-${triggerId}`)).toContainText(mine);
      await axeWhenStill(page, testInfo);
      await capture(page, testInfo, 'triggers-list');

      // Bob is neither its author nor in a team: not found.
      await bobPage.goto(appPath(`/triggers/${triggerId}`));
      await expect(
        bobPage.getByRole('heading', { level: 1, name: 'Page not found' }),
      ).toBeVisible();
    } finally {
      await deleteTriggers(admin, apiPath, [name]);
      await disconnectJira(alice, apiPath, seed);
    }
  });

  test('V9: an author who leaves pauses the trigger; an admin reassigns it and the new author accepts it @serial', async ({
    adminPage,
    api,
    apiPath,
    appPath,
    pageAs,
    stubs,
    seed,
  }, testInfo) => {
    const name = `Erin’s triage ${testInfo.project.name}`;
    const admin = await api('admin');
    await deleteTriggers(admin, apiPath, [name]);

    // Erin, a member of her own for this test, in Everyone and Analysts, with her own Jira account.
    const email = `erin.${testInfo.project.name}@acme.test`;
    const rootApi = await loginAs(root.email, root.password);
    const users: { id: string; email: string }[] = await rootApi.all('/api/admin/users');
    const erinId =
      users.find((u) => u.email === email)?.id ??
      (
        await rootApi.post('/api/admin/users', {
          email,
          displayName: `Erin ${testInfo.project.name}`,
          password,
          instanceAdmin: false,
        })
      ).id;
    const members: { userId: string }[] = await admin.all(apiPath('/members'));
    if (!members.some((m) => m.userId === erinId)) {
      await admin.post(apiPath('/members'), { email, role: 'MEMBER' });
    }
    // Erin alone, so that the projects that run this at the same moment all keep their Erin.
    for (const group of ['Everyone', 'Analysts']) {
      await admin.put(apiPath(`/groups/${seed.groups[group]}/members/${erinId}`));
    }
    const erin = await loginAs(email, password);
    await stubs.addIdentity(
      'jira',
      `jira-token-erin-${testInfo.project.name}`,
      `erin-${testInfo.project.name}`,
    );
    await connectJira(erin, apiPath, seed, `jira-token-erin-${testInfo.project.name}`);
    const erinPrincipal: string = (await erin.get(apiPath('/me/model-access'))).principalId;
    const erinJira = await jiraAccountOf(erin, apiPath, seed);
    const created: Body = await erin.post(apiPath('/triggers'), {
      name,
      source: 'TRACKER',
      systemId: seed.systems.jira.id,
      events: [{ event: 'ASSIGNED' }],
      subject: 'ISSUE',
      scope: 'SHOP',
      conditions: [],
      repeat: 'EVERY_TIME',
      agentId: seed.agent.id,
      agentVersion: (await erin.get(apiPath(`/agents/${seed.agent.id}`))).version,
      instruction: 'Triage what is assigned to me.',
      settings: { model: company.agent.model },
      accounts: [{ systemId: seed.systems.jira.id, accountId: erinJira }],
      payerPrincipalId: erinPrincipal,
    });
    try {
      // Erin leaves the company.
      await admin.delete(apiPath(`/members/${erinId}`));

      const page = adminPage;
      await page.goto(appPath('/triggers?status=PAUSED'));
      await expect(
        page.getByTestId(`trigger-${created.id}`).getByTestId('trigger-asks'),
      ).toHaveText('Paused');
      await expect(
        page.getByTestId(`trigger-${created.id}`).getByTestId('trigger-note'),
      ).toContainText('Its author left');
      await page.getByTestId(`trigger-${created.id}`).getByTestId('trigger-link').click();
      const notice = page.getByTestId('paused-notice');
      await expect(notice).toContainText('An admin reassigns it to another member');
      await axeWhenStill(page, testInfo);
      await capture(page, testInfo, 'trigger-author-left');

      // Reassigned to Bob: svc-dev is not his to use, so it is not offered, and keeping the rows is refused.
      // An option is the holder and the account (rowKey in trigger-draft.ts).
      const svcDevJira = `${seed.serviceIdentity.id}:${seed.serviceIdentity.accounts.jira}`;
      await page.getByTestId('reassign-trigger').click();
      const dialog = page.getByTestId('reassign-dialog');
      await dialog.locator('#reassign-author').selectOption(seed.people.bob.id);
      const jiraRow = dialog.locator(`#reassign-row-${seed.systems.jira.id}`);
      await expect(jiraRow.locator(`option[value="${svcDevJira}"]`)).toHaveCount(0);
      await dialog.getByTestId('confirm-reassign').click();
      await expect(dialog.getByTestId('reassign-error')).toBeVisible();
      await capture(page, testInfo, 'reassign-refused');

      // To Carol, in Analysts, who may: reassigned, and it stays paused until Carol accepts it (H2).
      await dialog.locator('#reassign-author').selectOption(seed.people.carol.id);
      await expect(jiraRow.locator(`option[value="${svcDevJira}"]`)).toHaveCount(1);
      await jiraRow.selectOption(svcDevJira);
      await dialog.locator('#reassign-payer').selectOption(seed.serviceIdentity.id);
      await dialog.getByTestId('confirm-reassign').click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId('to-accept-waits')).toContainText('Carol');
      await page.getByTestId('tab-accounts').click();
      await expect(page.getByTestId('trigger-pays')).toContainText('svc-dev’s budget');
      await page.getByTestId('tab-firings').click();
      // The admin sees it wait for Carol and cannot resume it in her place; Carol accepts its table, its payer
      // and, where needed, its open events from her page, and it runs again.
      await expect(page.getByTestId('paused-notice')).toBeVisible();
      await expect(page.getByTestId('resume-trigger')).toHaveCount(0);
      await expect(page.getByTestId('accept-reassigned')).toHaveCount(0);
      const carolPage = await pageAs('carol');
      await carolPage.goto(appPath(`/triggers/${created.id}`));
      await expect(carolPage.getByTestId('accept-reassigned')).toBeVisible();
      if ((await carolPage.getByTestId('accept-ack-needed').count()) > 0) {
        await carolPage.locator('#trigger-accept-acknowledge').check();
      }
      await carolPage.getByTestId('accept-trigger').click();
      await expect(carolPage.getByTestId('paused-notice')).toHaveCount(0);
      await expect(carolPage.getByTestId('accept-trigger')).toHaveCount(0);
      await expect(carolPage.getByTestId('run-now')).toBeVisible();
    } finally {
      await deleteTriggers(admin, apiPath, [name]);
      await admin.delete(apiPath(`/members/${erinId}`)).catch(() => undefined);
      await Promise.all([rootApi.dispose(), erin.dispose()]);
    }
  });
});

/** A person's own Jira account's id, from Accounts. */
async function jiraAccountOf(api: Api, path: Path, seed: SeedState): Promise<string | undefined> {
  const mine: { items: { system: { id: string }; account?: { id: string } | null }[] } =
    await api.get(path('/me/accounts'));
  return mine.items.find((i) => i.system.id === seed.systems.jira.id)?.account?.id;
}

/** Someone logged in through the API, in a request context of their own (no persona's cookies). */
async function loginAs(email: string, secret: string): Promise<Api> {
  const context = await request.newContext({
    baseURL: urls.server,
    storageState: { cookies: [], origins: [] },
  });
  const api = new Api(context, urls.server);
  await api.get('/api/auth/providers');
  api.me = await api.post('/api/auth/login', { email, password: secret });
  return api;
}
