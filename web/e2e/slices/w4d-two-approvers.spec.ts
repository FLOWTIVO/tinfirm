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
 * W4d, two approvers for a tool (ADR-0124), against the real server: Alice's own agent sets GitHub's comment to
 * "Two approvers". The scripted runner calls it in her conversation. Alice sees who approves and has no button; the
 * Admin and the Owner, who may not read her conversation the same way, each approve the call from the inbox; it runs
 * only after the second. The agent is this test's own, so no other spec's approvals change.
 */

/** The decision a run's request raised, from its ack. */
function decisionOf(ack: { payload?: unknown }): string {
  const id = (ack.payload as { decisionId?: string } | null)?.decisionId;
  expect(id, 'the ack names the decision').toBeTruthy();
  return id!;
}

/** A decision's row of what needs the reader, folded or open in place. */
function need(page: Page, decisionId: string): Locator {
  return page.locator(`[data-testid=inbox-need][data-decision-id="${decisionId}"]`);
}

/** A decision's whole card. */
function card(page: Page, decisionId: string): Locator {
  return page.locator(`[data-testid=decision][data-decision-id="${decisionId}"]`);
}

async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  if (!process.env['E2E_SCREENSHOTS']) return;
  await page.evaluate(() => document.fonts.ready);
  await shoot(page, testInfo, 'w4d', name);
  await shoot(page, testInfo, 'w4d', name, { dark: true });
}

test.describe('W4d: two approvers for a tool', { tag: ['@app', '@phone'] }, () => {
  test('a call runs only after two approvers who are not its person', async ({
    alicePage,
    adminPage,
    ownerPage,
    api,
    apiPath,
    appPath,
    runner,
    seed,
    startConversation,
  }, testInfo) => {
    const alice = await api('alice');
    const github = seed.systems.github;
    const agent = await alice.post(apiPath('/agents'), {
      name: `Payer ${testInfo.project.name} ${Date.now()}`,
      runtimes: ['CLAUDE_CODE'],
      systems: [
        {
          systemId: github.id,
          tools: [
            { name: 'get', mode: 'ALLOW' },
            { name: 'comment', mode: 'ASK', twoApprovers: true },
          ],
        },
      ],
    });

    // Her settings of it name a model: her budget pays for nothing else (MODEL_REQUIRED).
    await alice.put(apiPath(`/agents/${agent.id}/settings/me`), { model: company.agent.model });
    try {
      // The editor shows the setting beside "Needs approval"; the agent's page says it in words.
      await alicePage.goto(appPath(`/agents/${agent.id}`));
      const comment = alicePage.locator(`[data-system="${github.id}"] [data-tool=comment]`);
      await expect(comment.locator('[data-mode]')).toHaveText('Needs two approvers');
      await alicePage.goto(appPath(`/agents/${agent.id}/edit`));
      const sections = alicePage.getByRole('button', { name: 'All sections' });
      if (await sections.isVisible()) await sections.click();
      await alicePage
        .getByRole('tab')
        .filter({ has: alicePage.getByText('What it may use', { exact: true }) })
        .click();
      const expand = alicePage.locator(`[aria-controls="system-body-${github.id}"]`);
      if ((await expand.getAttribute('aria-expanded')) !== 'true') await expand.click();
      const row = alicePage.locator(`#system-body-${github.id} [data-tool=comment]`);
      await expect(row.getByTestId('two-approvers')).toBeChecked();
      await expect(alicePage.getByTestId('two-approvers-hint')).toContainText(
        'two people other than the person who started the conversation',
      );
      await expect(
        alicePage.locator(`#system-body-${github.id} [data-tool=get]`).getByTestId('two-approvers'),
      ).toHaveCount(0);
      await row.scrollIntoViewIfNeeded();
      await expectNoHorizontalOverflow(alicePage);
      await capture(alicePage, testInfo, 'editor-two-approvers');

      const { conversation, run } = await startConversation(
        'alice',
        `Comment on acme/shop#1 after two approvals (${testInfo.project.name})`,
        { agentId: agent.id },
      );
      const decisionId = decisionOf(
        await runner.approval(run.runId, { tool: `${github.handle}_comment` }),
      );

      // Alice, whose conversation it is, sees who approves, and has no button.
      await alicePage.goto(appPath(`/conversations/${conversation.id}`));
      const hers = card(alicePage, decisionId);
      await expect(hers.getByTestId('decision-approvals')).toContainText('Needs two approvers');
      await expect(hers.getByTestId('decision-approvals')).toContainText('0 of 2');
      await expect(hers.getByTestId('decision-read-only')).toContainText(
        'Waiting for two approvers among the company’s Owners and Admins',
      );
      await expect(hers.locator('[data-testid^=decide-]')).toHaveCount(0);
      await expectNoAxeViolations(alicePage, testInfo);
      await expectNoHorizontalOverflow(alicePage);
      await capture(alicePage, testInfo, 'conversation-waits-for-two');

      // The Admin may not read the conversation: the row names none, and the card shows the call.
      await adminPage.goto(appPath('/inbox'));
      const adminRow = need(adminPage, decisionId);
      await expect(adminRow).toBeVisible();
      await expect(adminRow.getByTestId('inbox-row-conversation')).toHaveCount(0);
      await expect(adminRow).toContainText('Two approvers');
      await adminRow.getByRole('button', { name: 'Add a note' }).click();
      const first = card(adminPage, decisionId);
      await expect(first.getByTestId('decision-approvals')).toContainText('0 of 2');
      await expect(first.getByTestId('decision-hint')).toContainText('Your approval is one of two');
      await expectNoAxeViolations(adminPage, testInfo);
      await expectNoHorizontalOverflow(adminPage);
      await capture(adminPage, testInfo, 'inbox-first-approver');
      await first.getByTestId('decide-APPROVED').click();
      await expect(
        adminPage.getByTestId('inbox-done').filter({ hasText: 'Approved, 1 of 2' }),
      ).toBeVisible();
      // Nothing ran: the decision is open with one approval, and it is no longer the Admin's to decide.
      await expect
        .poll(async () => {
          const d = await alice.get(apiPath(`/decisions/${decisionId}`));
          return [d.status, (d.approvals as unknown[]).length, d.result ?? null];
        })
        .toEqual(['OPEN', 1, null]);
      await adminPage.reload();
      await expect(need(adminPage, decisionId)).toHaveCount(0);

      // Alice sees the first approval.
      await alicePage.reload();
      await expect(card(alicePage, decisionId).getByTestId('decision-approvals')).toContainText(
        '1 of 2: Adam Admin approved',
      );
      await capture(alicePage, testInfo, 'conversation-one-of-two');

      // The Owner is the second approver: the call runs, as Alice's account.
      await ownerPage.goto(appPath('/inbox'));
      const ownerRow = need(ownerPage, decisionId);
      await expect(ownerRow).toBeVisible();
      await ownerRow.getByTestId('inbox-quick-APPROVED').click();
      await expect(
        ownerPage.getByTestId('inbox-done').filter({ hasText: 'Approved' }),
      ).toBeVisible();
      await expect
        .poll(async () => {
          const d = await alice.get(apiPath(`/decisions/${decisionId}`));
          return [d.status, d.outcome, (d.approvals as unknown[]).length, !!d.result];
        })
        .toEqual(['DECIDED', 'APPROVED', 2, true]);
      await alicePage.reload();
      await expect(card(alicePage, decisionId).getByTestId('decision-approvals')).toHaveText(
        'Approved by Adam Admin and Olivia Owner.',
      );

      const turn = await runner.awaitRun({ conversationId: conversation.id, state: 'running' });
      expect(turn.runId).not.toBe(run.runId);
      await runner.finish(turn.runId);
    } finally {
      // The agent is this test's own: it goes with its conversation, so that no other spec lists it.
      await alice.delete(apiPath(`/agents/${agent.id}`)).catch(() => undefined);
    }
  });
});
