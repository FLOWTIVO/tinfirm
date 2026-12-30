import type { Page, TestInfo } from '@playwright/test';
import { company } from '../harness/config';
import {
  expect,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  shoot,
  test,
} from '../fixtures';

/**
 * W10, test cases for an agent (ADR-0138), against the real server. Alice saves how a conversation with her own
 * agent began, from its menu. In the editor she changes the instructions and, before she saves them, runs the case
 * on that change: the scripted runner gets the changed prompt, and the comment it would write is held as a proposal,
 * so GitHub sees nothing. She reads the new result beside the old one and judges it Better. The agent keeps its
 * version until she saves.
 */

async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  if (!process.env['E2E_SCREENSHOTS']) return;
  await page.evaluate(() => document.fonts.ready);
  await shoot(page, testInfo, 'w10', name);
  await shoot(page, testInfo, 'w10', name, { dark: true });
}

test.describe('W10: test cases for an agent', { tag: ['@app', '@phone'] }, () => {
  test('a change is run on how a past conversation began before it is saved', async ({
    alicePage: page,
    api,
    apiPath,
    appPath,
    runner,
    seed,
    startConversation,
    stubs,
  }, testInfo) => {
    const alice = await api('alice');
    const github = seed.systems.github;
    const name = `Triager ${testInfo.project.name} ${Date.now()}`;
    const agent = await alice.post(apiPath('/agents'), {
      name,
      instructions: 'Answer in one sentence.',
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
      // What the agent does today: it answers, and writes nothing.
      const request = `Checkout fails for guest users (${testInfo.project.name} ${Date.now()})`;
      const { conversation, run } = await startConversation('alice', request, {
        agentId: agent.id,
      });
      await runner.finish(run.runId, {
        summary: 'The guest flow never opens a session, so the **checkout** has no cart to read.',
      });
      await expect
        .poll(
          async () =>
            (await alice.get(apiPath(`/conversations/${conversation.id}`))).activeRunId ?? null,
        )
        .toBeNull();

      // From the conversation's menu, with who reads it from then on.
      await page.goto(appPath(`/conversations/${conversation.id}`));
      await page.getByTestId('conversation-menu').click();
      await page.getByTestId('save-test-case').click();
      const dialog = page.getByTestId('test-case-dialog');
      await expect(dialog.getByTestId('test-case-shares')).toContainText(
        `Everyone who edits ${name} will read what started your conversation`,
      );
      await dialog.getByLabel('Name').fill('Guest checkout');
      await expectNoAxeViolations(page, testInfo);
      await capture(page, testInfo, 'save-as-test-case');
      await dialog.getByTestId('test-case-save').click();
      await expect(dialog).toHaveCount(0);

      // The editor: a change that is not saved, tried on the case.
      await page.goto(appPath(`/agents/${agent.id}`));
      await expect(page.getByTestId('agent-tests')).toBeVisible();
      await page.getByTestId('edit-agent').click();
      const sections = page.getByRole('button', { name: 'All sections' });
      if (await sections.isVisible()) await sections.click();
      await page.getByRole('tab').filter({ hasText: 'Instructions' }).click();
      const markdown = page.getByRole('radio', { name: 'Markdown' });
      if (await markdown.isVisible()) await markdown.click();
      await page
        .locator('#agent-instructions')
        .fill('Answer in one sentence, and comment the cause on the issue.');
      await page.getByTestId('try-on-tests').click();
      const panel = page.getByTestId('agent-tests-panel');
      await expect(panel.getByTestId('test-runs-on')).toContainText(
        'Runs on your unsaved change of the instructions, over version 1.',
      );
      await expect(panel.getByTestId('test-case-request')).toHaveText(request);
      await expect(panel.getByTestId('run-tests')).toBeDisabled();
      await panel.getByLabel('Guest checkout').check();
      await panel.scrollIntoViewIfNeeded();
      await expectNoAxeViolations(page, testInfo);
      await expectNoHorizontalOverflow(page);
      await capture(page, testInfo, 'editor-try-on-test-cases');
      await panel.getByTestId('run-tests').click();
      await expect(panel.getByTestId('latest-test')).toHaveAttribute('data-state', 'RUNNING');

      // The test's turn has the change and the case's words; its comment is held.
      const [started] = (await alice.get(apiPath(`/agents/${agent.id}/tests`))).items;
      const turn = await runner.awaitRun({ conversationId: started.id, state: 'running' });
      expect(turn.prompt).toContain('comment the cause on the issue');
      expect(turn.prompt).toContain(request);
      const comment = `The guest flow opens no session. (${started.id})`;
      await runner.tool(turn.runId, {
        tool: `${github.handle}_comment`,
        arguments: { key: 'acme/shop#1', body: comment },
      });
      await runner.finish(turn.runId, {
        summary: 'Guests get no session, so checkout has no cart. I commented the cause.',
      });

      // Beside the old result, judged by a person.
      await panel.getByTestId('compare-test').click();
      const both = page.getByTestId('test-comparison');
      await expect(both.getByTestId('comparison-before')).toContainText(
        'The guest flow never opens a session',
      );
      const after = both.getByTestId('comparison-after');
      await expect(after).toContainText('I commented the cause.');
      await expect(after.getByTestId('result-write')).toContainText('comment on GitHub');
      await expect(after.getByTestId('result-write').locator('pre')).toContainText(comment);
      await both.getByTestId('mark-BETTER').click();
      await expect(both.getByTestId('mark-BETTER')).toHaveAttribute('aria-pressed', 'true');
      await expectNoAxeViolations(page, testInfo);
      await capture(page, testInfo, 'comparison');
      await page.keyboard.press('Escape');
      await expect(panel.getByTestId('test-mark')).toHaveText('Better than before');

      // GitHub saw no comment, and the agent is as it was: the change still waits for its Save.
      expect((await stubs.calls()).filter((c) => JSON.stringify(c).includes(started.id))).toEqual(
        [],
      );
      expect((await alice.get(apiPath(`/agents/${agent.id}`))).version).toBe(1);
      await expect(page.getByTestId('save-status')).toContainText('Changed:');

      // The page of the cases, and the test's own conversation with the way back to the comparison.
      await page.goto(appPath(`/agents/${agent.id}/tests`));
      await expect(page.getByTestId('latest-test')).toHaveAttribute('data-mark', 'BETTER');
      await expectNoAxeViolations(page, testInfo);
      await expectNoHorizontalOverflow(page);
      await capture(page, testInfo, 'test-cases');
      await page.goto(appPath(`/conversations/${started.id}`));
      await expect(page.getByTestId('conversation-test')).toContainText('Guest checkout');
      await expect(page.getByTestId('test-request')).toHaveText(request);
      await expect(page.getByTestId('proposal-title')).toHaveText('comment on GitHub');
      await expectNoAxeViolations(page, testInfo);
      await expectNoHorizontalOverflow(page);
      await capture(page, testInfo, 'test-conversation');
      await page.getByTestId('compare-test').click();
      await expect(page.getByTestId('test-comparison')).toContainText('I commented the cause.');

      // A test is no conversation of the list: it is found from its case.
      const listed = (await alice.get(apiPath('/conversations'))).items as { id: string }[];
      expect(listed.map((c) => c.id)).not.toContain(started.id);
    } finally {
      await alice.delete(apiPath(`/agents/${agent.id}`)).catch(() => undefined);
    }
  });
});
