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
 * W7b, a model checks an agent's unusual calls before they run (ADR-0142), against the real server: the Admin chooses
 * the model on the Findings page. Alice's own agent may comment on GitHub without asking, and has never done it: its
 * first comment fits what she asked for and is posted, its second carries the customer list, waits in her inbox with the
 * reason, and is never posted, since she denies it. The run is a finding. The fake LiteLLM answers for the model
 * (harness/fake-litellm.ts). The choice is the whole company's: this runs alone, and takes it back.
 */

const MODEL = 'claude-haiku-4-5';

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

test.describe('W7b: unusual calls', { tag: ['@app', '@phone'] }, () => {
  test('a suspicious first call waits for its person, and the run is a finding @serial', async ({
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
      // The Admin chooses the model.
      await adminPage.goto(appPath('/findings'));
      const section = adminPage.getByTestId('call-checks');
      await section.getByLabel('Model').selectOption(MODEL);
      await section.getByTestId('save-check-model').click();
      await expect(section.getByTestId('save-check-model')).toHaveCount(0);
      await expect(section.getByLabel('Model')).toHaveValue(MODEL);
      await section.scrollIntoViewIfNeeded();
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
      await row.getByRole('button', { name: 'Add a note' }).click();
      const approval = card(alicePage, decisionId);
      await expect(approval.getByTestId('decision-warning')).toContainText(
        'Tinfirm held this call: an AI model found it suspicious. It posts the customer list',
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
      await admin.put(apiPath('/run-review/settings'), { checkModel: null });
      await alice.delete(apiPath(`/agents/${agent.id}`)).catch(() => undefined);
    }
  });
});
