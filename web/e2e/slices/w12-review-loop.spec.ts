import type { Page, TestInfo } from '@playwright/test';
import type { Body } from '../harness/api.ts';
import type { RunnerRun } from '../harness/control-client.ts';
import { company } from '../harness/config.ts';
import {
  expect,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  shoot,
  test,
} from '../fixtures';

/**
 * W12, triggers that hear each other (ADR-0140), against the real server, its polls and its write-back, with the Jira
 * stub and the scripted runner. Alice lets her trigger "Review" hear "Fix" in the editor. A result of the one's agent,
 * written as a comment, then wakes the other's; after one round the review waits, her inbox says so, and she lets it
 * go on from the trigger's page.
 */

async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  if (!process.env['E2E_SCREENSHOTS']) return;
  await page.evaluate(() => document.fonts.ready);
  await shoot(page, testInfo, 'w12', name);
  await shoot(page, testInfo, 'w12', name, { dark: true });
  await page.emulateMedia({ colorScheme: 'light' });
}

async function checked(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  // The toast's entering animation lowers the contrast that axe measures for a moment.
  await page.waitForTimeout(800);
  await expectNoAxeViolations(page, testInfo);
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo, name);
}

/** Asks until `read` answers something: Tinfirm reads the tracker once a minute, so for a minute and a half. */
async function eventually<T>(what: string, read: () => Promise<T | undefined>): Promise<T> {
  const until = Date.now() + 90_000;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

test.describe('W12: a review and its fixes', { tag: ['@app', '@phone'] }, () => {
  test('two triggers wake each other for a round, then a person lets them go on', async ({
    alicePage: page,
    api,
    apiPath,
    appPath,
    runner,
    stubs,
    seed,
  }, testInfo) => {
    test.setTimeout(480_000);
    const phone = testInfo.project.name === 'phone';
    const issue = phone ? 'SHOP-71' : 'SHOP-70';
    const alice = await api('alice');
    const { version } = await alice.get(apiPath(`/agents/${seed.agent.id}`));
    await stubs.putJiraIssue({
      key: issue,
      summary: `Totals are wrong (${testInfo.project.name})`,
    });
    const create = (name: string): Promise<Body> =>
      alice.post(apiPath('/triggers'), {
        name: `${name} ${testInfo.project.name}`,
        source: 'TRACKER',
        systemId: seed.systems.jira.id,
        // Its own label keeps other tests' issues out of it.
        events: [{ event: 'COMMENTED' }],
        conditions: [{ labels: [`loop-${testInfo.project.name}`] }],
        subject: 'ISSUE',
        scope: 'SHOP',
        repeat: 'EVERY_TIME',
        agentId: seed.agent.id,
        agentVersion: version,
        instruction: `${name} the change.`,
        settings: { model: company.agent.model },
        accounts: [
          { systemId: seed.systems.jira.id, accountId: seed.serviceIdentity.accounts.jira },
        ],
        payerPrincipalId: seed.serviceIdentity.id,
        teamGroupId: seed.groups['Analysts'],
        results: { comment: true, review: false, onSuccess: [], onFailure: [] },
        acknowledgeOpenEvents: true,
      });
    await stubs.putJiraIssue({ key: issue, labels: [`loop-${testInfo.project.name}`] });
    const fix = await create('Fix');
    const review = await create('Review');
    /** The newest firing of a trigger with this outcome that another agent caused. */
    const heard = (trigger: Body, outcome: string, count: number): Promise<Body> =>
      eventually(`${trigger.name}: ${outcome}`, async () => {
        const page: Body = await alice.get(apiPath(`/triggers/${trigger.id}/firings`));
        const found = page.items.filter((f: Body) => f.outcome === outcome && f.heardTriggerId);
        return found.length === count ? found[0] : undefined;
      });
    /** The turn that a firing's conversation runs now. */
    const working = (firing: Body): Promise<RunnerRun> =>
      runner.awaitRun({ conversationId: firing.conversationId, state: 'running' });
    try {
      await alice.patch(apiPath(`/triggers/${fix.id}`), {
        hears: { triggerIds: [review.id], maxRounds: 3 },
      });

      // Alice ticks "Fix" in the editor of "Review", and is asked after one round.
      await page.goto(appPath(`/triggers/${review.id}/edit`));
      const when = page.getByTestId('section-index').locator('[data-section="when"]');
      await expect(when).toBeVisible();
      if (phone) await when.click();
      await page.locator('#trigger-hears-open').click();
      const field = page.getByTestId('hears-panel');
      await expect(field.locator(`[data-hears="${review.id}"]`)).toHaveCount(0);
      await field.locator(`[data-hears="${fix.id}"] input`).check();
      await field.getByLabel('Ask a person after').selectOption({ label: '1 round' });
      await checked(page, testInfo, 'editor-hears');
      await field.getByTestId('hears-done').click();
      await expect(page.locator('#trigger-hears-open')).toContainText(
        'Asks a person after 1 round',
      );
      await checked(page, testInfo, 'editor');
      await page.getByTestId('save-trigger').click();
      await expect(page).toHaveURL(new RegExp(`/triggers/${review.id}$`));
      await page.getByTestId('tab-rule').click();
      await page.getByTestId('rule-goes-on').getByRole('button').click();
      const hears = page.getByTestId('trigger-hears');
      await expect(hears).toContainText(fix.name);
      await expect(hears).toContainText('After 1 round on one issue it waits');
      await page.keyboard.press('Escape');

      // The result of "Fix", a comment, starts the review; the review's result continues "Fix".
      const started: Body = await alice.post(apiPath(`/triggers/${fix.id}/run`), {
        subjectKey: issue,
      });
      let run = await working(started);
      await runner.finish(run.runId, { summary: 'I rounded the total.' });
      const reviewed = await heard(review, 'STARTED', 1);
      run = await working(reviewed);
      expect(run.prompt).toContain(`The agent of the trigger "${fix.name}"`);
      expect(run.prompt).toContain('I rounded the total.');
      await runner.finish(run.runId, { summary: 'The tax is still wrong.' });
      const continued = await heard(fix, 'CONTINUED', 1);
      expect(continued.conversationId).toBe(started.conversationId);
      run = await working(started);
      await runner.finish(run.runId, { summary: 'I fixed the tax.' });

      // Its one round is used up: the review waits, and Alice's inbox takes her to it.
      await heard(review, 'SKIPPED_ROUNDS', 1);
      await page.goto(appPath('/inbox'));
      const item = page
        .getByTestId('inbox-notice')
        .filter({ hasText: review.name })
        .filter({ hasText: 'Other agents woke it' });
      await expect(item).toContainText(
        `Other agents woke it once on ${issue}: it waits until a person lets it go on`,
      );
      await checked(page, testInfo, 'inbox');
      await item.getByRole('link', { name: 'Open its firings' }).click();
      await expect(page).toHaveURL(new RegExp(`/triggers/${review.id}#firings$`));
      const waits = page.locator('[data-outcome="SKIPPED_ROUNDS"]');
      await expect(waits).toContainText('Waits for a person');
      await expect(waits).toContainText(`by the agent of ${fix.name}`);
      await checked(page, testInfo, 'firings');

      // She lets it go on: the review gets what came last, and nothing waits any more.
      await page.getByTestId('go-on').click();
      await expect(page.getByTestId('go-on')).toHaveCount(0);
      await expect(waits).toContainText('Waited for a person');
      run = await working(reviewed);
      expect(run.prompt).toContain('let the work with the other agents go on');
      expect(run.prompt).toContain('I fixed the tax.');
      await runner.finish(run.runId, { summary: 'Nothing is left to fix.' });
      await page.goto(appPath('/inbox'));
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(item).toHaveCount(0);
    } finally {
      for (const trigger of [fix, review]) {
        await alice.delete(apiPath(`/triggers/${trigger.id}`)).catch(() => undefined);
      }
    }
  });
});
