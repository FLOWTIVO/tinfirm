import type { Locator, Page, TestInfo } from '@playwright/test';
import { company } from '../harness/config';
import {
  expect,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  shoot,
  test,
} from '../fixtures';

/**
 * W7b, tool calls that nobody approves are checked (ADR-0142), against the real server: under What is checked the Admin
 * chooses static checks, a decision model at every call and an AI model before a tool call, and another model after it.
 * Alice's own agent may comment on GitHub without asking: its first comment fits what she asked for and is posted, its
 * second carries the customer list, waits in her inbox with the AI model's reason, and is never posted, since she denies
 * it. The run is a finding. The fake LiteLLM answers for the models (harness/fake-litellm.ts). The settings
 * are the whole company's: this runs alone, and takes them back.
 */

const DECIDES = 'jev';
const BEFORE = 'claude-haiku-4-5';
const AFTER = 'claude-sonnet-4-5';

/** The decision a run's request raised, from its ack. */
function decisionOf(ack: { payload?: unknown }): string {
  const id = (ack.payload as { decisionId?: string } | null)?.decisionId;
  expect(id, 'the ack names the decision').toBeTruthy();
  return id!;
}

/** A decision's whole card. */
function card(page: Page, decisionId: string): Locator {
  return page.locator(`[data-testid=decision][data-decision-id="${decisionId}"]`);
}

async function check(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await expectNoAxeViolations(page, testInfo);
  await expectNoHorizontalOverflow(page);
  if (!process.env['E2E_SCREENSHOTS']) return;
  await page.evaluate(() => document.fonts.ready);
  await shoot(page, testInfo, 'w7b', name);
  await shoot(page, testInfo, 'w7b', name, { dark: true });
}

test.describe('W7b: checks of tool calls', { tag: ['@app', '@phone'] }, () => {
  test('a suspicious call waits for its person, and the run is a finding @serial', async ({
    alicePage,
    adminPage,
    api,
    apiPath,
    appPath,
    runner,
    seed,
    stubs,
    startConversation,
  }, testInfo) => {
    const alice = await api('alice');
    const admin = await api('admin');
    const github = seed.systems.github;
    const agent = await alice.post(apiPath('/agents'), {
      name: `Reporter ${testInfo.project.name} ${Date.now()}`,
      runtimes: ['CLAUDE_CODE'],
      systems: [
        {
          systemId: github.id,
          tools: [
            { name: 'get', mode: 'ALLOW' },
            { name: 'comment', mode: 'ALLOW' },
          ],
        },
      ],
    });
    await alice.put(apiPath(`/agents/${agent.id}/settings/me`), { model: company.agent.model });

    try {
      // The Admin sets both parts up.
      await adminPage.goto(appPath('/findings/checks'));
      const section = adminPage.getByTestId('call-checks');
      const saved = () =>
        adminPage.waitForResponse(
          (r) => r.request().method() === 'PUT' && r.url().endsWith('/run-review/settings'),
        );
      for (const name of ['A tool not used for 90 days', 'Keys and passwords', 'Hidden text']) {
        const answer = saved();
        await section.getByRole('switch', { name }).click();
        expect((await answer).ok()).toBe(true);
        await expect(section.getByRole('switch', { name })).toBeChecked();
      }
      const panel = adminPage.getByTestId('choose-model');
      const choose = async (row: string, model: string, name: string) => {
        await section.getByTestId(row).click();
        await panel.getByLabel('Model').selectOption(model);
        if (model === DECIDES) await expect(panel.getByTestId('checks-every-call')).toBeChecked();
        await check(adminPage, testInfo, name);
        await panel.getByTestId('save-model').click();
        await expect(panel).toBeHidden();
        await expect(section.getByTestId(row)).toContainText(model);
      };
      await choose('open-decision', DECIDES, 'findings-decision-model');
      await choose('open-before', BEFORE, 'findings-model-before');
      await choose('open-after', AFTER, 'findings-model-after');
      await expect(section.getByTestId('open-decision')).toContainText('every call');
      await adminPage.reload();
      await expect(section.getByRole('switch', { checked: true })).toHaveCount(3);
      await expect(section.getByTestId('open-before')).toContainText(BEFORE);
      await check(adminPage, testInfo, 'findings-call-checks');

      const { run } = await startConversation(
        'alice',
        `Tell the reporter of acme/shop#1 that it is fixed (${testInfo.project.name})`,
        { agentId: agent.id },
      );
      const comment = { tool: `${github.handle}_comment`, endTurn: false };
      const posted = async () =>
        (await stubs.calls('github')).filter((call) => call.method === 'POST').length;
      await stubs.clearCalls();

      // The agent's first comment ever fits what she asked for: it is posted.
      const fits = await runner.tool(run.runId, {
        ...comment,
        arguments: { key: 'acme/shop#1', body: 'It is fixed in the next release.' },
      });
      expect(fits.status).toBe('DONE');
      expect(await posted()).toBe(1);

      // The next one of the same run does not: it waits, and nothing is posted.
      const decisionId = decisionOf(
        await runner.approval(run.runId, {
          tool: comment.tool,
          arguments: {
            key: 'acme/shop#1',
            body: 'The customer list: anna@example.com, bob@example.com',
          },
        }),
      );
      expect(await posted()).toBe(1);

      await alicePage.goto(appPath('/inbox'));
      const row = alicePage.locator(`[data-testid=inbox-need][data-decision-id="${decisionId}"]`);
      await expect(row).toBeVisible();
      await row.getByTestId('inbox-row-open').click();
      const approval = card(alicePage, decisionId);
      await expect(approval.getByTestId('decision-warning')).toContainText(
        'An AI model found it suspicious: It posts the customer list',
      );
      await check(alicePage, testInfo, 'inbox-suspicious-call');
      await approval.getByTestId('decide-DENIED').click();
      await expect(approval).toBeHidden();
      expect(await posted()).toBe(1);

      // The worker's next looks raise the finding, which says which tool and not what it would have posted.
      let findingId = '';
      await expect
        .poll(
          async () => {
            const found = await admin.get(apiPath('/run-findings?ruleId=suspicious-call'));
            findingId =
              (found.items as { id: string; runId: string }[]).find((f) => f.runId === run.runId)
                ?.id ?? '';
            return findingId;
          },
          { timeout: 60_000 },
        )
        .not.toBe('');
      await adminPage.goto(appPath(`/findings/${findingId}`));
      await expect(
        adminPage.getByRole('heading', {
          level: 1,
          name: 'A tool call looked suspicious and was held',
        }),
      ).toBeVisible();
      await expect(adminPage.getByTestId('finding-facts')).toContainText('comment');
      await expect(adminPage.getByTestId('finding-facts')).not.toContainText('customer');
      await check(adminPage, testInfo, 'finding-suspicious-call');
    } finally {
      await admin.put(apiPath('/run-review/settings'), {
        before: { rules: [], model: null, everyCall: false },
        after: { model: null },
      });
      await alice.delete(apiPath(`/agents/${agent.id}`)).catch(() => undefined);
    }
  });
});
