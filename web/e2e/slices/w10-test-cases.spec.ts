import type { Page, TestInfo } from '@playwright/test';
import { company } from '../harness/config';
import {
  expect,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  shoot,
  test,
} from '../fixtures';
import { openEditorSection } from '../agent-pages';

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
      await openEditorSection(page, 'instructions');
      const markdown = page.getByRole('radio', { name: 'Markdown' });
      if (await markdown.isVisible()) await markdown.click();
      await page
        .locator('#agent-instructions')
        .fill('Answer in one sentence, and comment the cause on the issue.');
      await page.getByTestId('save-agent').click();
      await expect(page.getByTestId('save-panel')).toContainText('What changes');
      await page.getByTestId('try-first').click();
      const cases = page.getByTestId('agent-tests-panel');
      await expect(cases.getByTestId('test-runs-on').first()).toContainText(
        'Runs your unsaved change of the instructions.',
      );
      await expect(cases.getByTestId('run-tests')).toBeDisabled();
      await cases.getByLabel('Pick Guest checkout').check();
      await expectNoAxeViolations(page, testInfo);
      await expectNoHorizontalOverflow(page);
      await capture(page, testInfo, 'editor-try-on-test-cases');
      await cases.getByTestId('run-tests').click();
      await expect(cases.locator('[data-case] [data-state]')).toHaveAttribute(
        'data-state',
        'RUNNING',
      );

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

      // Beside the old result, judged by a person. A phone shows one of the two at a time.
      await cases.getByTestId('test-case').click();
      await expect(page.getByTestId('test-case-request')).toContainText(request);
      const both = page.locator('app-agent-test-case');
      const side = async (name: string) => {
        if (testInfo.project.name === 'phone') {
          await both.locator('app-segmented').getByText(name, { exact: true }).click();
        }
      };
      await side('Before');
      await expect(both.getByTestId('comparison-before')).toContainText(
        'The guest flow never opens a session',
      );
      await side('This test');
      const after = both.getByTestId('comparison-after');
      await expect(after).toContainText('I commented the cause.');
      await expect(after.getByTestId('result-write')).toContainText('comment on GitHub');
      await expect(after.getByTestId('result-write').locator('pre')).toContainText(comment);
      await both.getByTestId('mark-BETTER').click();
      await expect(both.getByTestId('mark-BETTER')).toHaveAttribute('aria-pressed', 'true');
      await expectNoAxeViolations(page, testInfo);
      await capture(page, testInfo, 'comparison');

      // GitHub saw no comment, and the agent is as it was: the change still waits for its Save.
      expect((await stubs.calls()).filter((c) => JSON.stringify(c).includes(started.id))).toEqual(
        [],
      );
      expect((await alice.get(apiPath(`/agents/${agent.id}`))).version).toBe(1);
      await page.getByRole('link', { name: 'Back to the test cases' }).click();
      await expect(cases.locator('[data-case] [data-state]')).toHaveAttribute(
        'data-mark',
        'BETTER',
      );
      await page.getByRole('link', { name: 'Back to the editor' }).click();
      await expect(page.getByTestId('save-agent')).toBeEnabled();

      // The page of the cases, and the test's own conversation with the way back to the comparison.
      await page.goto(appPath(`/agents/${agent.id}/tests`));
      await expect(page.locator('[data-case] [data-state]')).toHaveAttribute('data-mark', 'BETTER');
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
      await expect(page).toHaveURL((url) => url.pathname === appPath(`/agents/${agent.id}/tests`));
      await expect(page.getByTestId('comparison-after')).toContainText('I commented the cause.');

      // A test is no conversation of the list: it is found from its case.
      const listed = (await alice.get(apiPath('/conversations'))).items as { id: string }[];
      expect(listed.map((c) => c.id)).not.toContain(started.id);
    } finally {
      await alice.delete(apiPath(`/agents/${agent.id}`)).catch(() => undefined);
    }
  });
});
