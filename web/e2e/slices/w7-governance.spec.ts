import { type Locator, type Page, request, type TestInfo } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { Api } from '../harness/api.ts';
import { root, urls } from '../harness/config.ts';
import {
  expect,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  shoot,
  test,
} from '../fixtures';

/** W7's review screenshots go to docs/screenshots/web/w7/. */
const SLICE = 'w7';

function unique(testInfo: TestInfo): string {
  return `${testInfo.project.name}-${Date.now().toString(36)}`;
}

/** Axe with no serious or critical finding, no sideways scroll, and the review shot once the toasts went. */
async function check(page: Page, testInfo: TestInfo, shot?: string, dialog = false): Promise<void> {
  await expectNoAxeViolations(page, testInfo);
  await expectNoHorizontalOverflow(page);
  if (shot) {
    if (process.env['E2E_SCREENSHOTS']) {
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 });
    }
    await shoot(page, testInfo, SLICE, shot, { fullPage: !dialog });
  }
}

/** A button that was just enabled fades in; axe reads its colours only once it has. */
async function settled(button: Locator): Promise<void> {
  await expect(button).toBeEnabled();
  await expect(button).toHaveCSS('opacity', '1');
}

async function openPage(page: Page, path: string, heading: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
}

async function loginAsRoot(): Promise<Api> {
  const context = await request.newContext({
    baseURL: urls.server,
    storageState: { cookies: [], origins: [] },
  });
  const api = new Api(context, urls.server);
  await api.get('/api/auth/providers');
  api.me = await api.post('/api/auth/login', { email: root.email, password: root.password });
  return api;
}

/**
 * W7, governance (the plan §7; the package 6 contract; CONVENTIONS §15.11 to §15.13), against the real server: the
 * company's runs stopped and lifted (a conversation's turn waits, then runs), a member suspended and resumed, a legal
 * hold stopping an erasure, the audit exported, and the pages around them. Every test puts back what it changed: the
 * stop is lifted, the suspension and the hold undone.
 */
test.describe('W7: governance', { tag: ['@app', '@phone'] }, () => {
  test.use({ persona: 'admin' });

  test('the company’s runs: stopped, a turn waits, then runs after the lift @serial', async ({
    page,
    appPath,
    apiPath,
    api,
    pageAs,
    runner,
    startConversation,
  }, testInfo) => {
    const admin = await api('admin');
    const alice = await api('alice');
    const { conversation, run } = await startConversation('alice', `W7 stop ${unique(testInfo)}`);
    try {
      await openPage(page, appPath('/kill-switches'), 'Security');
      await expect(page.getByTestId('runs-going')).toBeVisible();
      await check(page, testInfo, 'kill-switches');

      await page.getByTestId('stop-runs').click();
      const dialog = page.getByTestId('stop-dialog');
      await expect(dialog.getByTestId('stop-dialog-confirm')).toBeDisabled();
      await dialog.getByLabel('Why').fill('A key may have leaked');
      await settled(dialog.getByTestId('stop-dialog-confirm'));
      await check(page, testInfo, 'stop-dialog', true);
      await dialog.getByTestId('stop-dialog-confirm').click();
      await expect(page.getByTestId('runs-stopped')).toContainText('“A key may have leaked”');
      // Every page says so, with who and why.
      const line = page.getByTestId('runs-stopped-banner');
      await expect(line).toContainText('“A key may have leaked”');
      await check(page, testInfo, 'kill-switches-stopped');
      await page.goto(appPath('/inbox'));
      await expect(line).toContainText('Every agent is stopped.');
      await check(page, testInfo, 'inbox-stopped');

      // The running turn was cancelled; Alice's message is taken, and its turn waits.
      await expect
        .poll(async () => (await alice.get(apiPath(`/runs/${run.runId}`))).status, {
          timeout: 15_000,
        })
        .toBe('CANCELLED');
      await alice.post(apiPath(`/conversations/${conversation.id}/messages`), {
        body: 'Go on once the stop is lifted',
      });
      await expect
        .poll(async () => {
          const c = await alice.get(apiPath(`/conversations/${conversation.id}`));
          const runId = c.activeRunId as string | null;
          return runId ? (await alice.get(apiPath(`/runs/${runId}`))).queueReason?.code : null;
        })
        .toBe('COMPANY_STOPPED');
      const refused = await alice.raw('POST', apiPath('/conversations'), {
        agentId: (await alice.get(apiPath(`/conversations/${conversation.id}`))).agentId,
        message: 'A new one',
      });
      expect(refused.status()).toBe(409);
      expect((await refused.json()).code).toBe('COMPANY_STOPPED');

      // Alice sees the banner on her pages.
      const alicePage = await pageAs('alice');
      await alicePage.goto(appPath('/agents'));
      await expect(alicePage.getByTestId('runs-stopped-banner')).toContainText(
        'Every agent is stopped.',
      );
      await expect(alicePage.getByTestId('runs-stopped-banner').getByRole('button')).toHaveCount(0);
      await check(alicePage, testInfo, 'banner-member');

      // The lift: the waiting turn goes to the runner.
      await line.getByRole('button', { name: 'Lift' }).click();
      await expect(page.getByTestId('lift-dialog')).toContainText('No other switch is on.');
      await page.getByTestId('confirm-lift').click();
      await expect(page.getByText('Every agent works again')).toBeVisible();
      await expect(line).toHaveCount(0);
      const next = await runner.awaitRun({ conversationId: conversation.id, state: 'running' });
      expect(next.runId).not.toBe(run.runId);
    } finally {
      await admin.raw('DELETE', apiPath('/runs-stop'));
    }
  });

  test('a system paused and resumed from the switches’ page @serial', async ({
    page,
    appPath,
    apiPath,
    api,
    seed,
  }, testInfo) => {
    const admin = await api('admin');
    try {
      await openPage(page, appPath('/kill-switches'), 'Security');
      await page.getByTestId('pause-system').click();
      const dialog = page.getByTestId('pause-dialog');
      await dialog.getByLabel('System').selectOption({ label: seed.systems.jira.name });
      await dialog.getByLabel('Why').fill('Jira answers slowly');
      await dialog.getByTestId('pause-dialog-confirm').click();
      const row = page.locator(`[data-switch="${seed.systems.jira.name}"]`);
      await expect(row).toContainText('“Jira answers slowly”');
      await check(page, testInfo, 'system-paused');

      await row.getByRole('button', { name: `Resume ${seed.systems.jira.name}` }).click();
      await expect(page.getByTestId('resume-dialog')).toContainText('Its pause paused no trigger.');
      await page.getByTestId('confirm-resume').click();
      await expect(row).toHaveCount(0);
    } finally {
      await admin.raw('POST', apiPath(`/systems/${seed.systems.jira.id}/resume`), {});
    }
  });

  test('a member suspended, who then sees only the switches, and resumed @serial', async ({
    page,
    appPath,
    apiPath,
    api,
    pageAs,
    seed,
  }, testInfo) => {
    const admin = await api('admin');
    const dave = seed.people.dave;
    try {
      await openPage(page, appPath('/members'), 'People');
      const row = page.getByTestId(`member-${dave.email}`);
      await row.getByRole('link').click();
      await page.getByTestId('member-actions').click();
      await page.getByTestId('suspend').click();
      const panel = page.getByTestId('suspend-member-panel');
      await panel.getByLabel('Reason').fill('His laptop was stolen');
      await panel.getByTestId('confirm-suspend').click();
      await expect(page.getByTestId('member-suspended')).toBeVisible();
      await expect(page.getByTestId('resume-member')).toBeVisible();
      await check(page, testInfo, 'member-suspended');
      await openPage(page, appPath('/members'), 'People');
      await expect(row).toContainText('Suspended');

      // Nobody suspends themselves: the admin's own page says who can.
      await openPage(
        page,
        appPath(`/members/${seed.people.admin.id}`),
        seed.people.admin.displayName,
      );
      await page.getByTestId('member-actions').click();
      await expect(page.getByTestId('remove')).toBeVisible();
      await expect(page.getByTestId('suspend')).toBeDisabled();
      await expect(page.getByTestId('suspend')).toContainText('Another admin can suspend you');
      await page.keyboard.press('Escape');

      // Dave reads only the switches' page, which tells him why.
      const davePage = await pageAs('dave');
      await davePage.goto(appPath('/kill-switches'));
      await expect(davePage.getByTestId('my-suspension')).toContainText('His laptop was stolen');
      await check(davePage, testInfo, 'suspended-member-view');
      const refused = await (await api('dave')).raw('GET', apiPath('/agents'));
      expect(refused.status()).toBe(403);

      // The switches' page lists him, and resumes him in place.
      await openPage(page, appPath('/kill-switches'), 'Security');
      const suspended = page.locator(`[data-switch="${dave.displayName}"]`);
      await expect(suspended).toContainText('His laptop was stolen');
      await check(page, testInfo, 'kill-switches-suspended');
      await suspended.getByRole('button', { name: `Resume ${dave.displayName}` }).click();
      await expect(suspended).toHaveCount(0);

      await openPage(page, appPath('/members'), 'People');
      await expect(row).toBeVisible();
      await expect(row).not.toContainText('Suspended');
    } finally {
      await admin.raw('POST', apiPath(`/members/${dave.id}/resume`));
    }
  });

  test('a member who leaves: the preview, the checklist and its closing', async ({
    page,
    appPath,
    api,
    apiPath,
    seed,
  }, testInfo) => {
    const suffix = unique(testInfo);
    const rootApi = await loginAsRoot();
    const admin = await api('admin');
    const email = `fay-${suffix}@acme.test`;
    const name = `Fay ${suffix}`;
    const fay = await rootApi.post('/api/admin/users', {
      email,
      displayName: name,
      password: seed.password,
      instanceAdmin: false,
    });
    try {
      await admin.post(apiPath('/members'), { email, role: 'MEMBER' });
      await openPage(page, appPath('/members'), 'People');
      await page.getByTestId(`member-${email}`).getByRole('link').click();
      await page.getByTestId('member-actions').click();
      await page.getByTestId('remove').click();
      const panel = page.getByTestId('remove-member-panel');
      await expect(panel).toContainText(`Remove ${name}?`);
      await expect(panel.getByTestId('departure-preview')).toContainText(
        'Nothing of theirs needs someone',
      );
      await check(page, testInfo, 'remove-preview', true);
      await panel.getByTestId('confirm-remove').click();

      await expect(page.getByRole('heading', { level: 1, name: `${name} left` })).toBeVisible();
      await expect(page.getByTestId('departure-triggers')).toContainText('None paused');
      await check(page, testInfo, 'departure');

      // Left lists them until their list is closed, and leads back to it.
      await openPage(page, appPath('/left'), 'People');
      const open = page.getByTestId('left-list').getByRole('link').filter({ hasText: name });
      await expect(open).toContainText('Ready to close');
      await check(page, testInfo, 'left');
      await open.click();
      await expect(page.getByRole('heading', { level: 1, name: `${name} left` })).toBeVisible();

      await page.getByTestId('close-departure').click();
      await expect(page).toHaveURL(/\/left$/);
      await expect(open).toHaveCount(0);
    } finally {
      await rootApi.raw('DELETE', `/api/admin/users/${fay.id}`);
    }
  });

  test('spend, and the alerts on budgets', async ({ page, appPath, seed }, testInfo) => {
    await openPage(page, appPath('/spend'), 'Models and spend');
    const shown = page.getByTestId('spend-table').or(page.getByTestId('spend-empty'));
    await expect(shown).toBeVisible();
    await check(page, testInfo, 'spend');

    // One sheet holds the days, the second grouping and the filters; a phone opens it from its head.
    const phone = testInfo.project.name === 'phone';
    const openFilter = () => page.getByTestId(phone ? 'spend-open-filter' : 'spend-filter').click();
    await openFilter();
    const filters = page.getByTestId('spend-filters');
    await filters.getByLabel('Who paid').selectOption({ label: seed.people.alice.displayName });
    await filters.getByLabel('Counted from').selectOption('GATEWAY');
    await check(page, testInfo, 'spend-filters', true);
    await filters.getByTestId('spend-show').click();
    await expect(filters).toBeHidden();
    await expect(page.getByTestId('spend-chips').getByRole('button')).toHaveCount(2);
    await expect(shown).toBeVisible();
    await page.getByTestId('spend-chip-payerId').click();
    await expect(page.getByTestId('spend-chips').getByRole('button')).toHaveCount(1);

    // The radio is visually hidden inside its pill: a click on its own box lands beside the pill, so the pill's label
    // is what a person, and the test, clicks.
    const grouping = page.getByRole('radiogroup', { name: 'Spend by' });
    await grouping.locator('label[data-value="agent"]').click();
    await expect(grouping.getByRole('radio', { name: 'Agent' })).toBeChecked();
    await expect(shown).toBeVisible();
    await openFilter();
    await filters.getByLabel('Then by').selectOption('model');
    await filters.getByTestId('spend-show').click();
    await expect(filters).toBeHidden();
    await expect(shown).toBeVisible();

    await page.getByTestId('place-tabs').getByRole('link', { name: 'Budgets' }).click();
    await expect(page.getByTestId('open-alerts')).toContainText('Alerts at 80% and 100%');
    await page.getByTestId('open-alerts').click();
    const alerts = page.getByTestId('alerts-panel');
    await alerts.getByTestId('alert-add').click();
    await alerts.getByLabel('Percentage of a budget').fill('150');
    await alerts.getByLabel('Percentage of a budget').press('Enter');
    // No budget is spent to 150%: it is refused at once.
    await expect(alerts.getByRole('alert')).toBeVisible();
    await check(page, testInfo, 'budget-alerts', true);
  });

  test(
    'a member reads their own spend',
    { tag: '@phone' },
    async ({ pageAs, appPath }, testInfo) => {
      const alicePage = await pageAs('alice');
      // The company's spend sends whoever does not manage it to their own.
      await openPage(alicePage, appPath('/spend'), 'My spend');
      await expect(alicePage).toHaveURL(/\/accounts\/spend$/);
      await expect(
        alicePage.getByTestId('spend-table').or(alicePage.getByTestId('spend-empty')),
      ).toBeVisible();
      await check(alicePage, testInfo, 'spend-member');
    },
  );

  test('the audit: its daily checks and an export as NDJSON', async ({
    page,
    appPath,
  }, testInfo) => {
    await openPage(page, appPath('/audit'), 'Security');
    // One line says what the latest daily check found, or that none ran yet.
    await expect(page.getByTestId('audit-checks')).toContainText(
      /Nothing was altered|The check failed|Not checked yet/,
    );
    await page.getByTestId('open-export').click();
    const dialog = page.getByTestId('audit-export');
    await dialog.getByLabel('Entries', { exact: true }).selectOption('seq');
    await dialog.getByLabel('First entry').fill('1');
    await dialog.getByLabel('Last entry').fill('20');
    await expect(dialog.getByTestId('export-summary')).toContainText('Entry 1 to 20');
    const download = page.waitForEvent('download');
    await dialog.getByTestId('export-audit').click();
    const file = await (await download).path();
    const lines = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(lines[0]).toMatchObject({ kind: 'export', fromSeq: 1, toSeq: 20, count: 20 });
    expect(lines.at(-1).kind).toBe('head');
    expect(lines[1]).toMatchObject({ seq: 1 });
    expect(lines[1].hash).toMatch(/^[0-9a-f]{64}$/);
    await expect(dialog.getByTestId('export-done')).toContainText('The download has started');

    // An inverted range is refused before asking.
    await dialog.getByLabel('First entry').fill('30');
    await expect(dialog.getByTestId('export-audit')).toBeDisabled();
    await expect(dialog).toContainText('The first entry must come before the last.');
    await dialog.getByLabel('First entry').fill('1');
    await check(page, testInfo, 'audit-export');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // Every entry is checked now, and the line says so.
    await page.getByTestId('verify-chain').click();
    await expect(page.getByTestId('open-audit-checks')).toContainText(
      'Nothing was altered. Checked just now',
    );
    await page.getByTestId('open-audit-checks').click();
    await expect(page.getByTestId('audit-checks-panel')).toContainText('Was anything altered?');
    await check(page, testInfo, 'audit-checks');
  });

  test('a finding of the review of runs: raised after the run, read and triaged by an admin', async ({
    page,
    appPath,
    apiPath,
    api,
    runner,
    startConversation,
  }, testInfo) => {
    const admin = await api('admin');
    const { conversation, run } = await startConversation(
      'alice',
      `W7 finding ${unique(testInfo)}`,
    );
    // The run asks for five hosts its agent does not have: the rule `access-requests` (ADR-0125).
    const tag = Date.now().toString(36);
    for (let host = 0; host < 5; host++) {
      await runner.requestNetwork(run.runId, {
        host: `w7-${tag}-${host}.example.org`,
        reason: 'To fetch a file',
        endTurn: host === 4,
      });
    }
    // The worker follows the audit log: the finding is there within its next looks, never in the turn itself.
    let findingId = '';
    await expect
      .poll(
        async () => {
          const found = await admin.get(apiPath(`/run-findings?ruleId=access-requests`));
          findingId =
            (found.items as { id: string; runId: string }[]).find((f) => f.runId === run.runId)
              ?.id ?? '';
          return findingId;
        },
        { timeout: 60_000 },
      )
      .not.toBe('');

    await openPage(page, appPath('/findings'), 'Security');
    const row = page.locator(`[data-finding="${findingId}"]`);
    await expect(row).toContainText('Many requests for access in one run');
    await expect(row.getByTestId('finding-severity')).toHaveText('Medium');
    await check(page, testInfo, 'findings');
    await shoot(page, testInfo, SLICE, 'findings', { dark: true });

    // The filters stay in the address.
    await page.getByTestId('open-filter').click();
    const filters = page.getByTestId('finding-filters');
    await filters.getByLabel('How serious').selectOption('HIGH');
    await expect(page).toHaveURL(/severity=HIGH/);
    await check(page, testInfo, 'findings-filters');
    await filters.getByRole('button', { name: 'Close' }).click();
    await expect(filters).toBeHidden();
    await expect(row).toHaveCount(0);
    await page.getByTestId('severity-chip').click();
    await expect(row).toBeVisible();

    await row.getByRole('link').click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Many requests for access in one run' }),
    ).toBeVisible();
    await expect(page.getByTestId('finding-facts')).toContainText(`w7-${tag}-0.example.org`);
    await expect(page.getByTestId('evidence-event')).toHaveCount(5);
    // Alice's personal conversation is not an Admin's to open: its id, and no link to it or to its run.
    const said = page.getByTestId('finding-run');
    await expect(said).toContainText(conversation.id.slice(0, 8));
    await expect(said.getByRole('link')).toHaveCount(0);
    await check(page, testInfo, 'finding');
    await shoot(page, testInfo, SLICE, 'finding', { dark: true });

    await page.getByTestId('decide-CONFIRMED').click();
    const decision = page.getByTestId('decide-finding');
    await decision.getByLabel('Note').fill('Asked the agent’s owner');
    await settled(decision.getByTestId('save-status'));
    await check(page, testInfo, 'finding-decide');
    await decision.getByTestId('save-status').click();
    await expect(decision).toBeHidden();
    // Where the finding covers its list, deciding it leads back there: it is no longer among the open ones.
    await expect(row).toHaveCount(0);
    await page.goto(appPath(`/findings/${findingId}`));
    await expect(page.getByTestId('finding-decided')).toContainText('Confirmed, says');
    await expect(page.getByTestId('finding-decided')).toContainText('Asked the agent’s owner');
    await check(page, testInfo, 'finding-confirmed');

    // The change is in the audit log, without the note.
    const audited = await admin.get(
      apiPath(`/audit-events?action=run_finding.status_changed&targetId=${findingId}`),
    );
    expect(audited.items).toHaveLength(1);
    expect(audited.items[0].details).toMatchObject({ from: 'OPEN', to: 'CONFIRMED' });
    expect(JSON.stringify(audited.items[0])).not.toContain('Asked the agent');
  });
});

test.describe('W7: retention, as the Owner', { tag: ['@app', '@phone'] }, () => {
  test.use({ persona: 'owner' });

  test('a legal hold on a person stops their erasure, until it is lifted @serial', async ({
    page,
    appPath,
    apiPath,
    api,
    seed,
  }, testInfo) => {
    const owner = await api('owner');
    const carol = seed.people.carol;
    const reason = `Litigation ${unique(testInfo)}`;
    try {
      await openPage(page, appPath('/retention'), 'Retention');
      await expect(page.getByTestId('periods')).toContainText('These are the defaults.');
      await expect(page.getByLabel('Conversations’ content')).toHaveValue('365');

      // A shorter period is counted before it is saved; discarded, nothing changed.
      await page.getByLabel('Conversations’ content').fill('30');
      await expect(page.getByTestId('due-proposed')).toContainText(
        'With these periods, the next sweep deletes',
      );
      await page
        .getByRole('region', { name: 'Unsaved changes' })
        .getByRole('button', { name: 'Discard' })
        .click();
      await expect(page.getByLabel('Conversations’ content')).toHaveValue('365');
      await expect(page.getByTestId('due-proposed')).toHaveCount(0);

      // One section at a time: the holds, then the erasure, from the rail.
      await page.getByRole('tab', { name: 'Legal holds' }).click();
      await page.getByTestId('set-hold').click();
      const dialog = page.getByTestId('hold-dialog');
      await dialog.locator('label[data-value="person"]').click();
      await dialog.getByLabel('Person', { exact: true }).selectOption({ label: carol.displayName });
      await dialog.getByLabel('Why').fill(reason);
      await expect(dialog.getByTestId('hold-untold')).toContainText('is not told');
      await settled(dialog.getByTestId('hold-dialog-confirm'));
      await check(page, testInfo, 'hold-dialog', true);
      await dialog.getByTestId('hold-dialog-confirm').click();
      const hold = page.locator(`[data-hold="${carol.displayName}"]`);
      await expect(hold).toContainText(reason);
      await expect(page.getByRole('tab', { name: 'Legal holds' })).toContainText('1 active');

      // The erasure's dry run names the hold on the person at its review, and whom to ask; there
      // is no way on to the erasure while it stands.
      await expect(dialog).toHaveCount(0);
      await page.getByRole('tab', { name: 'Erase on request' }).click();
      await page.locator('#erase-person').selectOption({ label: carol.displayName });
      await page.getByTestId('erase-review').click();
      await expect(page.getByTestId('erasure-held')).toContainText(reason);
      await expect(page.getByTestId('erasure-ask')).toContainText('You set it');
      await expect(page.getByTestId('erasure-counted')).toBeVisible();
      await expect(page.getByTestId('erase-next')).toHaveCount(0);
      await check(page, testInfo, 'retention');

      await page.getByTestId('erase-to-holds').click();
      await hold.getByRole('button', { name: `Lift the hold on ${carol.displayName}` }).click();
      await page.getByTestId('confirm-lift-hold').click();
      await expect(hold).toHaveCount(0);

      // Lifted, the dry run counts again and the review lets the erasure go on to its confirmation.
      await page.getByRole('tab', { name: 'Erase on request' }).click();
      await expect(page.getByTestId('erasure-held')).toHaveCount(0);
      await expect(page.getByTestId('erasure-counted')).toBeVisible();
      await expect(page.getByTestId('erase-next')).toBeEnabled();
    } finally {
      for (const h of await owner.all<{ id: string; principalId?: string }>(apiPath('/holds'))) {
        if (h.principalId === carol.principalId)
          await owner.raw('DELETE', apiPath(`/holds/${h.id}`));
      }
    }
  });
});
