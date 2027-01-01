import type { Page } from '@playwright/test';
import type { Api, Body } from '../harness/api.ts';
import { McpClient } from '../harness/mcp-client.ts';
import { openEditorSection } from '../agent-pages';
import {
  expect,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  type SeedState,
  shoot,
  test,
} from '../fixtures';

/**
 * W8, drafts (ADR-0132): a person's AI client proposes agents, triggers and changes over the company's MCP endpoint,
 * and only the person applies them, on the drafts' page or in the editors. Each test drafts as a client of its own
 * name, for Alice, and ends with none of its drafts waiting and what it made deleted.
 */

type Path = (suffix: string) => string;

/** What a test made of these names, deleted: the triggers first, since they name their agent. */
async function cleanUp(alice: Api, path: Path, client: string, names: string[]): Promise<void> {
  const { items } = await alice.get(path('/drafts'));
  for (const draft of items as Body[]) {
    if (draft.clientName === client && draft.state === 'PROPOSED') {
      await alice.post(path(`/drafts/${draft.id}/discard`), {});
    }
  }
  for (const kind of ['triggers', 'agents']) {
    const all: { id: string; name: string }[] = await alice.all(path(`/${kind}`));
    for (const one of all.filter((o) => names.includes(o.name))) {
      await alice.delete(path(`/${kind}/${one.id}`));
    }
  }
  const tokens: { id: string; name: string }[] = await alice.get('/api/me/tokens');
  for (const token of tokens.filter((t) => t.name === client)) {
    await alice.delete(`/api/me/tokens/${token.id}`);
  }
}

/** The agent and the trigger a client proposes when it is asked for weekly release notes. */
async function draftReleaseNotes(
  client: McpClient,
  seed: SeedState,
  names: { agent: string; trigger: string },
): Promise<{ agent: Body; trigger: Body; link: string }> {
  const { draft: agent, link } = await client.call('draft_agent', {
    name: names.agent,
    description: 'Reads the merged changes and writes the release notes of a version.',
    instructions:
      'You write the release notes of the shop.\n\nOne sentence per change, for the people who use it.\nNever name a customer.',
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
    repositories: [{ repositoryId: seed.repository.id, access: 'READ' }],
    note: 'You asked for release notes that write themselves. It asks you before it comments.',
  });
  const { draft: trigger } = await client.call('draft_trigger', {
    name: names.trigger,
    agent: `draft:${agent.id}`,
    source: 'SCHEDULE',
    instruction: 'Write the release notes of what was merged this week.',
    schedule: { cron: '0 15 * * 5', zone: 'Europe/Prague' },
    model: 'claude-sonnet-4-5',
    note: 'It runs before the Friday release.',
  });
  return { agent, trigger, link };
}

const review = (page: Page) => page.getByTestId('draft-review');

test.describe('W8: drafts', { tag: '@app' }, () => {
  test(
    'an AI client drafts an agent and its trigger; the person reviews and applies both',
    { tag: '@phone' },
    async ({ alicePage: page, api, apiPath, appPath, seed }, testInfo) => {
      const phone = testInfo.project.name === 'phone';
      const name = `Claude Code ${testInfo.project.name}`;
      const names = {
        agent: `Notes ${testInfo.project.name}`,
        trigger: `Notes on Friday ${testInfo.project.name}`,
      };
      const alice = await api('alice');
      await cleanUp(alice, apiPath, name, Object.values(names));
      try {
        const client = await McpClient.connect(alice, seed.companyId, name);
        const { agent, link } = await draftReleaseNotes(client, seed, names);
        // The client gets a link for the person, and nothing was made.
        expect(link).toContain(`/c/${seed.companyId}/drafts/${agent.id}`);
        const before: Body[] = await alice.all(apiPath('/agents'));
        expect(before.map((a) => a.name)).not.toContain(names.agent);

        await page.goto(appPath('/inbox'));
        const row = page.locator('[data-kind=DRAFTS]').filter({ hasText: name });
        await expect(row).toContainText(`${name} drafted 2 changes`);
        await shoot(page, testInfo, 'w8', 'inbox');
        await row.getByRole('link', { name: 'Review' }).click();

        // The agent: what it may do, and which of it asks first.
        await expect(review(page)).toContainText(names.agent);
        const reach = page.getByTestId('draft-reach');
        await expect(reach).toContainText('Reads freely: Get an issue');
        await expect(reach).toContainText('Asks you first: Comment on an issue');
        await expect(reach).toContainText('Reads it only');
        await expect(page.getByTestId('drafts-list')).toBeVisible({ visible: !phone });
        await expectNoAxeViolations(page, testInfo);
        if (phone) await expectNoHorizontalOverflow(page);
        await shoot(page, testInfo, 'w8', 'review-agent');
        await page.getByTestId('draft-apply').click();
        await expect(page.getByTestId('draft-outcome')).toContainText(
          'Applied: the agent is there to use.',
        );
        await expect(page.getByTestId('draft-outcome')).toBeFocused();

        // Then its trigger, which had to wait for it: Alice's own accounts and budget.
        await page.getByTestId('draft-next').click();
        await expect(review(page)).toContainText(names.trigger);
        const rows = page.getByTestId('draft-rows');
        await expect(rows).toContainText(names.agent);
        await expect(rows).toContainText('Every Friday at 15:00 (Europe/Prague)');
        await expect(page.getByTestId('draft-applies')).toContainText('fires from then on');
        await expectNoAxeViolations(page, testInfo);
        await shoot(page, testInfo, 'w8', 'review-trigger');
        await page.getByTestId('draft-apply').click();
        await expect(page.getByTestId('draft-outcome')).toContainText('the trigger fires from now');
        await page.getByTestId('draft-open').click();
        await expect(page.getByRole('heading', { level: 1, name: names.trigger })).toBeVisible();

        // The client sees what came of them.
        const { items } = await client.call('list_drafts');
        expect((items as Body[]).map((d) => [d.title, d.state])).toEqual(
          expect.arrayContaining([
            [names.agent, 'APPLIED'],
            [names.trigger, 'APPLIED'],
          ]),
        );
      } finally {
        await cleanUp(alice, apiPath, name, Object.values(names));
      }
    },
  );

  test(
    'the person adjusts a drafted agent in the editor, and its save applies the draft',
    { tag: '@phone' },
    async ({ alicePage: page, api, apiPath, appPath, seed }, testInfo) => {
      const client = `Codex ${testInfo.project.name}`;
      const names = {
        agent: `Changelog ${testInfo.project.name}`,
        trigger: `Changelog on Friday ${testInfo.project.name}`,
      };
      const renamed = `${names.agent} mine`;
      const alice = await api('alice');
      const made = [...Object.values(names), renamed];
      await cleanUp(alice, apiPath, client, made);
      try {
        const mcp = await McpClient.connect(alice, seed.companyId, client);
        const { agent } = await draftReleaseNotes(mcp, seed, names);
        await page.goto(appPath(`/drafts/${agent.id}`));
        await page.getByTestId('draft-edit').click();
        await expect(page.getByTestId('edited-draft')).toContainText(
          `You adjust what ${client} drafted`,
        );
        await shoot(page, testInfo, 'w8', 'edit-first');
        await openEditorSection(page, 'who');
        await expect(page.getByLabel('Name', { exact: true })).toHaveValue(names.agent);
        await page.getByLabel('Name', { exact: true }).fill(renamed);
        await page.getByTestId('save-agent').click();
        await expect(page).toHaveURL(new URL(appPath(`/drafts/${agent.id}`), page.url()).href);
        await expect(page.getByTestId('draft-outcome')).toContainText('Applied');
        const agents: Body[] = await alice.all(apiPath('/agents'));
        const saved = agents.find((a) => a.name === renamed);
        expect(saved).toBeDefined();
        const { items } = await alice.get(apiPath('/drafts'));
        expect(items.find((d: Body) => d.id === agent.id).objectId).toBe(saved.id);
      } finally {
        await cleanUp(alice, apiPath, client, made);
      }
    },
  );

  test('a change shows against the agent as it is, says what it widens, and a discard is undone', async ({
    alicePage: page,
    api,
    apiPath,
    appPath,
    seed,
  }, testInfo) => {
    const client = `Cursor ${testInfo.project.name}`;
    const name = `Shop helper ${testInfo.project.name}`;
    const alice = await api('alice');
    await cleanUp(alice, apiPath, client, [name]);
    try {
      const agent: Body = await alice.post(apiPath('/agents'), {
        name,
        instructions: 'You answer questions about the shop.\nAnswer in English.',
        runtimes: ['CLAUDE_CODE'],
        systems: [{ systemId: seed.systems.jira.id, tools: [{ name: 'get', mode: 'ASK' }] }],
      });
      const mcp = await McpClient.connect(alice, seed.companyId, client);
      const { draft } = await mcp.call('draft_agent_systems', {
        agent: agent.id,
        systems: [
          {
            systemId: seed.systems.jira.id,
            tools: [
              { name: 'get', mode: 'ALLOW' },
              { name: 'comment', mode: 'ASK' },
            ],
          },
        ],
        note: 'It asked for the same read 14 times.',
      });
      await page.goto(appPath(`/drafts/${draft.id}`));
      await expect(page.getByTestId('change-rows')).toContainText('Jira · Get an issue');
      await expect(page.getByTestId('change-widens')).toContainText(
        'Jira · Get an issue: Allowed, where it needed your approval',
      );
      await expectNoAxeViolations(page, testInfo);
      await shoot(page, testInfo, 'w8', 'review-change');

      await page.getByTestId('draft-discard').click();
      await expect(page.getByTestId('draft-outcome')).toContainText('Discarded. Nothing changed.');
      await page.getByRole('button', { name: 'Undo' }).click();
      await page.getByTestId('draft-apply').click();
      await expect(page.getByTestId('draft-outcome')).toContainText('the agent is changed');
      const changed: Body = await alice.get(apiPath(`/agents/${agent.id}`));
      expect(changed.version).toBe(2);
      expect(changed.systems[0].tools.map((t: Body) => [t.name, t.mode]).sort()).toEqual([
        ['comment', 'ASK'],
        ['get', 'ALLOW'],
      ]);
    } finally {
      await cleanUp(alice, apiPath, client, [name]);
    }
  });
});
