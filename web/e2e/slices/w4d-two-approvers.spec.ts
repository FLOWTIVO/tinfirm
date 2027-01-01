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
 * Admin and the Owner, who may not read her conversation the same way, each open the call in the inbox and approve it;
 * the inbox keeps back what it would do until then, and Alice sees that each of them read it. It runs
 * only after the second. The agent is this test's own, so no other spec's approvals change.
 *
 * And the way back: the Admin, having approved, finds the call in the inbox's group "You approved" on the same
 * visit, takes the approval back with a note, and the call is denied for everyone and never runs.
 */

/** The decision a run's request raised, from its ack. */
function decisionOf(ack: { payload?: unknown }): string {
  const id = (ack.payload as { decisionId?: string } | null)?.decisionId;
  expect(id, 'the ack names the decision').toBeTruthy();
  return id!;
}

/** A decision's row in the inbox. */
function need(page: Page, decisionId: string): Locator {
  return page.locator(`[data-testid=inbox-need][data-decision-id="${decisionId}"]`);
}

/** A decision's whole card. */
function card(page: Page, decisionId: string): Locator {
  return page.locator(`[data-testid=decision][data-decision-id="${decisionId}"]`);
}

/** Opens a decision the inbox keeps back from its row, and shows the call, which is recorded. */
async function showCall(page: Page, decisionId: string): Promise<Locator> {
  await need(page, decisionId).getByTestId('inbox-row-open').click();
  await page.getByTestId('inbox-show-call').click();
  return card(page, decisionId);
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

      // The Admin may not read the conversation: the row names none and says only which tool waits. Showing
      // the call is recorded, so the row offers that alone, and the card then shows it.
      await adminPage.goto(appPath('/inbox'));
      const adminRow = need(adminPage, decisionId);
      await expect(adminRow).toBeVisible();
      await expect(adminRow.getByTestId('inbox-row-conversation')).toHaveCount(0);
      await expect(adminRow).toContainText('Two approvers');
      await adminRow.getByTestId('inbox-row-open').click();
      await expect(adminPage.getByTestId('inbox-unread-hint')).toContainText(
        'Showing it is recorded',
      );
      await expect(adminPage.locator('[data-testid^=decide-]')).toHaveCount(0);
      const readers = async () =>
        (await alice.get<unknown[]>(apiPath(`/conversations/${conversation.id}/reads`))).length;
      expect(await readers(), 'the inbox itself is no read of the call').toBe(0);
      await capture(adminPage, testInfo, 'inbox-call-kept-back');
      await adminPage.getByTestId('inbox-show-call').click();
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
      // It no longer needs the Admin: their inbox keeps it only as the approval they gave.
      await adminPage.reload();
      await expect(need(adminPage, decisionId)).toHaveCount(1);
      await expect(need(adminPage, decisionId)).toHaveAttribute('data-kind', 'APPROVAL_GIVEN');

      // Alice sees the first approval.
      await alicePage.reload();
      await expect(card(alicePage, decisionId).getByTestId('decision-approvals')).toContainText(
        '1 of 2: Adam Admin approved',
      );
      await capture(alicePage, testInfo, 'conversation-one-of-two');
      // And that the Admin read the call.
      expect(await readers()).toBe(1);

      // The Owner is the second approver: the call runs, as Alice's account.
      await ownerPage.goto(appPath('/inbox'));
      const ownerRow = need(ownerPage, decisionId);
      await expect(ownerRow).toBeVisible();
      await (await showCall(ownerPage, decisionId)).getByTestId('decide-APPROVED').click();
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
      expect(await readers()).toBe(2);

      const turn = await runner.awaitRun({ conversationId: conversation.id, state: 'running' });
      expect(turn.runId).not.toBe(run.runId);
      await runner.finish(turn.runId);
    } finally {
      // The agent is this test's own: it goes with its conversation, so that no other spec lists it.
      await alice.delete(apiPath(`/agents/${agent.id}`)).catch(() => undefined);
    }
  });

  test('the member who approved takes the approval back, and the call never runs', async ({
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
      name: `Refunder ${testInfo.project.name} ${Date.now()}`,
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
    await alice.put(apiPath(`/agents/${agent.id}/settings/me`), { model: company.agent.model });
    try {
      const { conversation, run } = await startConversation(
        'alice',
        `Comment on acme/shop#1, then think again (${testInfo.project.name})`,
        { agentId: agent.id },
      );
      const decisionId = decisionOf(
        await runner.approval(run.runId, { tool: `${github.handle}_comment` }),
      );

      // The Admin opens the call and approves it: one of two.
      await adminPage.goto(appPath('/inbox'));
      await (await showCall(adminPage, decisionId)).getByTestId('decide-APPROVED').click();
      await expect(
        adminPage.getByTestId('inbox-done').filter({ hasText: 'Approved, 1 of 2' }),
      ).toBeVisible();

      // Without a reload, the likeliest moment to think again: the inbox reads itself again, and the
      // call is none of what needs them. It waits in the group "You approved", as the approval they gave.
      const given = adminPage
        .getByTestId('inbox-given')
        .locator(`[data-testid=inbox-need][data-decision-id="${decisionId}"]`);
      await expect(given).toHaveAttribute('data-kind', 'APPROVAL_GIVEN');
      await expect(
        adminPage.getByTestId('inbox-needs').locator(`[data-decision-id="${decisionId}"]`),
      ).toHaveCount(0);
      await expect(adminPage.getByTestId('inbox-given').getByRole('heading')).toContainText(
        'You approved',
      );
      await expect(given).toContainText('1 of 2');
      await expect(given).toContainText('it waits for a second approver');
      // The inbox keeps the call back here too: showing it is another recorded read.
      const own = await showCall(adminPage, decisionId);

      // The card says that they approved and when, what it waits for, and offers one action.
      await expect(own.getByTestId('decision-approvals')).toContainText('1 of 2: you approved');
      await expect(own.getByTestId('decision-own-approval')).toContainText(
        'You approved this call',
      );
      await expect(own.getByTestId('decision-own-approval')).toContainText(
        'It waits for a second approver among the company’s Owners and Admins',
      );
      await expect(own.getByTestId('decision-own-approval').locator('time')).toHaveCount(1);
      await expect(own.getByTestId('decide-APPROVED')).toHaveCount(0);
      await expect(own.getByTestId('decide-DENIED')).toHaveCount(0);
      await expect(own.getByTestId('decision-own-approval').getByRole('button')).toHaveCount(1);
      await expectNoAxeViolations(adminPage, testInfo);
      await expectNoHorizontalOverflow(adminPage);
      await capture(adminPage, testInfo, 'inbox-you-approved');

      // Opening the action sends nothing; it says what taking the approval back does, and the focus
      // goes there. "Keep my approval" folds it and gives the focus back.
      await own.getByTestId('take-back-open').click();
      await expect(own.getByTestId('take-back-open')).toHaveAttribute('aria-expanded', 'true');
      await expect(own.getByTestId('take-back-hint')).toBeFocused();
      await own.getByTestId('take-back-cancel').click();
      await expect(own.getByTestId('take-back-step')).toHaveCount(0);
      await expect(own.getByTestId('take-back-open')).toBeFocused();
      await own.getByTestId('take-back-open').press('Enter');
      await expect(own.getByTestId('take-back-hint')).toBeFocused();
      await expect(own.getByTestId('take-back-hint')).toContainText('denies the call for everyone');
      await expect(own.getByTestId('take-back-hint')).toContainText(
        'It does not go back to waiting for two approvers',
      );
      await own.getByRole('textbox').fill('I misread the issue it comments on.');
      await expectNoAxeViolations(adminPage, testInfo);
      await expectNoHorizontalOverflow(adminPage);
      await capture(adminPage, testInfo, 'inbox-take-back');
      expect((await alice.get(apiPath(`/decisions/${decisionId}`))).status).toBe('OPEN');
      await own.getByTestId('decide-TAKE_BACK').click();
      await expect(
        adminPage.getByTestId('inbox-done').filter({ hasText: 'Approval taken back' }),
      ).toBeVisible();
      // The line the approval left on this visit is gone with it: the page says one thing.
      await expect(
        adminPage.getByTestId('inbox-done').filter({ hasText: 'Approved, 1 of 2' }),
      ).toHaveCount(0);

      // Denied for everyone, with the note; the call did not run.
      await expect
        .poll(async () => {
          const d = await alice.get(apiPath(`/decisions/${decisionId}`));
          return [d.status, d.outcome, d.note, d.result ?? null];
        })
        .toEqual(['DECIDED', 'DENIED', 'I misread the issue it comments on.', null]);
      await adminPage.reload();
      await expect(need(adminPage, decisionId)).toHaveCount(0);
      // Nothing is left for the second approver.
      await ownerPage.goto(appPath('/inbox'));
      await expect(ownerPage.getByTestId('inbox-filters')).toBeVisible();
      await expect(need(ownerPage, decisionId)).toHaveCount(0);

      // Alice reads the denial and its note in her conversation.
      await alicePage.goto(appPath(`/conversations/${conversation.id}`));
      const hers = card(alicePage, decisionId);
      await expect(hers.getByTestId('decision-status')).toHaveText('Denied');
      await expect(hers.getByTestId('decision-answer')).toContainText(
        'I misread the issue it comments on.',
      );
      await expect(hers.getByTestId('decision-result')).toHaveCount(0);
      await capture(alicePage, testInfo, 'conversation-taken-back');

      // The agent's next turn learns of the denial, and goes on without the call.
      const turn = await runner.awaitRun({ conversationId: conversation.id, state: 'running' });
      expect(turn.runId).not.toBe(run.runId);
      await runner.finish(turn.runId);
      expect((await alice.get(apiPath(`/decisions/${decisionId}`))).result ?? null).toBeNull();
    } finally {
      await alice.delete(apiPath(`/agents/${agent.id}`)).catch(() => undefined);
    }
  });
});
