import { readFile } from 'node:fs/promises';
import type { Page, TestInfo } from '@playwright/test';
import {
  expect,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  shoot,
  test,
} from '../fixtures';
import { openEditorSection } from '../agent-pages';

/**
 * W11, agents as files (ADR-0139), against the real server. Alice exports her own agent and reads a file without an
 * id or a person in it. She changes a line of it and imports it as a change of that agent: a draft shows what it
 * would change and that it widens, and the agent changes only once she applies it. The same file imported as a new
 * agent makes a second one. A template and a copy of an agent open the editor filled in, and store nothing until she
 * saves.
 */

async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  if (!process.env['E2E_SCREENSHOTS']) return;
  await page.evaluate(() => document.fonts.ready);
  await shoot(page, testInfo, 'w11', name);
  await shoot(page, testInfo, 'w11', name, { dark: true });
}

async function checked(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await expectNoAxeViolations(page, testInfo);
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo, name);
}

test.describe('W11: agents as files', { tag: ['@app', '@phone'] }, () => {
  test('an agent goes out as a file, and comes back as a change and as a new agent', async ({
    alicePage: page,
    api,
    apiPath,
    appPath,
    seed,
  }, testInfo) => {
    const alice = await api('alice');
    const { github } = seed.systems;
    const name = `Release helper ${testInfo.project.name} ${Date.now()}`;
    const agent = await alice.post(apiPath('/agents'), {
      name,
      description: 'Writes the release notes.',
      instructions: 'Write the release notes from the merged changes.',
      runtimes: ['CLAUDE_CODE'],
      systems: [
        {
          systemId: github.id,
          tools: [
            { name: 'get', mode: 'ALLOW' },
            { name: 'comment', mode: 'ASK' },
          ],
        },
      ],
      repositories: [{ repositoryId: seed.repository.id, access: 'READ' }],
    });
    const made: string[] = [agent.id];
    try {
      await page.goto(appPath(`/agents/${agent.id}`));
      await page.getByTestId('agent-menu').click();
      await expect(page.getByTestId('duplicate-agent')).toBeVisible();
      await capture(page, testInfo, 'agent-menu');
      const downloading = page.waitForEvent('download');
      await page.getByTestId('export-agent').click();
      const download = await downloading;
      expect(download.suggestedFilename()).toBe(`${agent.handle}.agent.md`);
      const file = await readFile(await download.path(), 'utf8');
      expect(file).toContain(`handle: ${github.handle}`);
      expect(file).toContain('comment: ASK');
      expect(file).toContain('Write the release notes from the merged changes.');
      for (const secret of [agent.id, github.id, seed.repository.id, 'alice']) {
        expect(file.toLowerCase()).not.toContain(secret);
      }

      // As a change of the same agent: one draft, which says what it widens.
      const changed = file
        .replace('comment: ASK', 'comment: ALLOW')
        .replace('from the merged changes.', 'from the merged changes, for the people who use it.');
      await page.getByTestId('agent-menu').click();
      await page.getByTestId('import-change').click();
      const dialog = page.getByTestId('agent-import-dialog');
      await expect(dialog.getByRole('heading')).toHaveText(`Import a change of ${name}`);
      await checked(page, testInfo, 'import-dialog');
      await dialog.getByTestId('agent-import-file').setInputFiles({
        name: 'release-helper.agent.md',
        mimeType: 'text/markdown',
        buffer: Buffer.from(changed),
      });
      await expect(dialog.getByTestId('agent-import-chosen')).toContainText(
        'release-helper.agent.md',
      );
      await dialog.getByTestId('agent-import-send').click();
      await expect(page).toHaveURL(/\/drafts\/[0-9a-f-]+$/);
      const review = page.getByTestId('draft-review');
      await expect(review.getByTestId('draft-from')).toContainText('release-helper.agent.md');
      await expect(review.getByTestId('change-rows')).toContainText('Allowed');
      await expect(review.getByTestId('change-widens')).toContainText('Allowed, where it needed');
      await checked(page, testInfo, 'change-review');
      expect((await alice.get(apiPath(`/agents/${agent.id}`))).version).toBe(1);
      await review.getByTestId('draft-apply').click();
      await expect(review.getByTestId('draft-outcome')).toContainText('the agent is changed');
      const after = await alice.get(apiPath(`/agents/${agent.id}`));
      expect(after.instructions).toContain('for the people who use it');
      expect(after.systems[0].tools.find((t: { name: string }) => t.name === 'comment').mode).toBe(
        'ALLOW',
      );

      // As a new agent, with its text pasted: its name is taken, and the draft says so.
      await page.goto(appPath('/agents'));
      await page.getByTestId('new-agent').click();
      await expect(page.getByTestId('describe-agent')).toBeVisible();
      await capture(page, testInfo, 'new-agent-menu');
      await page.getByTestId('import-agent').click();
      await page.getByTestId('agent-import-dialog').locator('#agent-import-text').fill(file);
      await page.getByTestId('agent-import-send').click();
      await expect(page).toHaveURL(/\/drafts\/[0-9a-f-]+$/);
      await expect(review.getByTestId('draft-note')).toContainText(`${name} 2`);
      await expect(review.getByTestId('draft-reach')).toContainText(seed.repository.name);
      await checked(page, testInfo, 'new-agent-review');
      await review.getByTestId('draft-apply').click();
      await expect(review.getByTestId('draft-outcome')).toContainText('the agent is there to use');
      await review.getByTestId('draft-open').click();
      await expect(page.locator('h1')).toHaveText(`${name} 2`);
      made.push(page.url().split('/').pop()!);
    } finally {
      for (const id of made) await alice.delete(apiPath(`/agents/${id}`)).catch(() => undefined);
    }
  });

  test('a new agent starts from a template, or from a copy of another', async ({
    alicePage: page,
    api,
    apiPath,
    appPath,
    seed,
  }, testInfo) => {
    const alice = await api('alice');
    const made: string[] = [];
    try {
      await page.goto(appPath('/agents'));
      await page.getByTestId('new-agent').click();
      await page.getByTestId('agent-templates').click();
      await expect(page).toHaveURL(appPath('/agents/templates'));
      await expect(page.getByRole('link', { name: 'Issue triager' })).toBeVisible();
      await expect(page.locator('li[data-testid^="template-"]')).toHaveCount(7);
      await checked(page, testInfo, 'templates');
      await page.getByRole('link', { name: 'Change request reviewer' }).click();
      const start = page.getByTestId('save-status');
      await expect(start).toHaveText('From the template Change request reviewer');
      await expect(page.getByTestId('start-notes')).toContainText('the repositories it reviews');
      await checked(page, testInfo, 'editor-from-template');
      await expect(page.locator('[data-section=reach]')).toContainText('GitHub');
      const named = `Reviewer ${testInfo.project.name} ${Date.now()}`;
      await openEditorSection(page, 'who');
      await page.locator('#agent-name').fill(named);
      // The template's own handle is free, but the other project may take it at the same time.
      await page.locator('#agent-handle').fill(`reviewer-${testInfo.project.name}`);
      await page.getByTestId('save-agent').click();
      await expect(page.locator('h1')).toHaveText(named);
      const id = page.url().split('/').pop()!;
      made.push(id);
      const agent = await alice.get(apiPath(`/agents/${id}`));
      expect(agent.version).toBe(1);
      expect(agent.systems).toHaveLength(1);
      expect(agent.systems[0].systemId).toBe(seed.systems.github.id);
      // It reads freely; every write asks first.
      for (const tool of agent.systems[0].tools as { effect: string; mode: string }[]) {
        expect(tool.mode).toBe(tool.effect === 'READ' ? 'ALLOW' : 'ASK');
      }

      await page.getByTestId('agent-menu').click();
      await page.getByTestId('duplicate-agent').click();
      await expect(start).toContainText(`A copy of ${named}`);
      await page.getByTestId('save-agent').click();
      await expect(page.locator('h1')).toHaveText(`Copy of ${named}`);
      made.push(page.url().split('/').pop()!);
      const copy = await alice.get(apiPath(`/agents/${made[1]}`));
      expect(copy.instructions).toBe(agent.instructions);
      expect(copy.shares).toEqual([]);
    } finally {
      for (const id of made) await alice.delete(apiPath(`/agents/${id}`)).catch(() => undefined);
    }
  });
});
