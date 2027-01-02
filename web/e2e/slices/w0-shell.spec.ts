import type { Page, TestInfo } from '@playwright/test';
import { expect, expectNoAxeViolations, expectNoHorizontalOverflow, test } from '../fixtures';
import { Api } from '../harness/api';
import { password, root, urls } from '../harness/config';

/** The places of each group of the menu, in order (src/app/core/places.ts). */
const WORK = ['Inbox', 'Conversations', 'Agents', 'Triggers'];
const COMPANY = ['Systems', 'Models and spend', 'People', 'Security', 'Settings'];

function nav(page: Page, name: string) {
  return page.getByRole('navigation', { name, exact: true });
}

/** A group's places, in order: a link has the name of its own, and the inbox's count or what "More" says of it. */
async function expectPlaces(page: Page, group: string, places: string[]) {
  const links = nav(page, group).getByRole('link');
  await expect(links).toHaveCount(places.length);
  await expect(links).toContainText(places);
}

/** On a phone these have a place in the bottom bar; "More" lists the rest of Work (src/app/shell/phone-nav.ts). */
const TABS = ['Inbox', 'Conversations', 'Agents'];

/** The page at `path`, with its navigation shown: on a phone the sheet behind "More" in the bottom bar. */
async function openNavigation(page: Page, path: string, title: string, testInfo: TestInfo) {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  if (testInfo.project.use.isMobile) {
    await page.getByRole('button', { name: 'More', exact: true }).click();
  }
}

/** What Work lists: everything in the sidebar; on a phone what the bottom bar has no place for. */
function work(testInfo: TestInfo): string[] {
  return testInfo.project.use.isMobile ? WORK.filter((item) => !TABS.includes(item)) : WORK;
}

/** axe, and on the phone no sideways scroll. */
async function check(page: Page, testInfo: TestInfo) {
  await expectNoAxeViolations(page, testInfo);
  if (testInfo.project.use.isMobile) await expectNoHorizontalOverflow(page);
}

/**
 * W0, the foundation (the plan §7): the shell and its navigation for the three roles (a member, an admin or the
 * owner, and an instance admin who is no member), and the shell while a long page scrolls.
 */
test.describe('W0: the shell', { tag: ['@app', '@phone'] }, () => {
  test('a member sees the four places of Work, and nothing of Company', async ({
    alicePage,
    appPath,
  }, testInfo) => {
    await openNavigation(alicePage, appPath('/inbox'), 'Inbox', testInfo);
    await expectPlaces(alicePage, 'Work', work(testInfo));
    await expect(nav(alicePage, 'Company')).toHaveCount(0);
    await expect(nav(alicePage, 'Tinfirm')).toHaveCount(0);
    await check(alicePage, testInfo);
  });

  test('an admin and the owner see the Company group too', async ({
    adminPage,
    ownerPage,
    appPath,
  }, testInfo) => {
    for (const page of [adminPage, ownerPage]) {
      await openNavigation(page, appPath('/inbox'), 'Inbox', testInfo);
      await expectPlaces(page, 'Work', work(testInfo));
      await expectPlaces(page, 'Company', COMPANY);
      await expect(nav(page, 'Tinfirm')).toHaveCount(0);
    }
    await check(adminPage, testInfo);

    await adminPage.goto(appPath('/settings'));
    await expect(adminPage.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expect(adminPage.getByTestId('settings-sections')).toContainText('What members may use');
  });

  test('an instance admin who is no member reaches the instance pages only', async ({
    browser,
    page,
  }, testInfo) => {
    // An instance admin of its own: the root comes to own companies that other specs make.
    const rootApi = await Api.login(urls.server, root.email, root.password);
    const suffix = `${testInfo.project.name}-${Date.now().toString(36)}`;
    const email = `ivy-${suffix}@tinfirm.test`;
    const ivy = await rootApi.post('/api/admin/users', {
      email,
      displayName: `Ivy ${suffix}`,
      password,
      instanceAdmin: true,
    });
    const api = await Api.login(urls.server, email, password);
    const state = testInfo.outputPath('instance-admin-state.json');
    await api.saveStorageState(state);
    await api.dispose();
    const context = await browser.newContext({
      storageState: state,
      viewport: page.viewportSize(),
      isMobile: testInfo.project.use.isMobile,
      hasTouch: testInfo.project.use.hasTouch,
      deviceScaleFactor: testInfo.project.use.deviceScaleFactor,
      baseURL: testInfo.project.use.baseURL,
    });
    try {
      const adminPage = await context.newPage();
      await openNavigation(adminPage, '/admin', 'Instance', testInfo);
      await expectPlaces(adminPage, 'Tinfirm', ['Instance']);
      await expect(nav(adminPage, 'Work')).toHaveCount(0);
      await expect(nav(adminPage, 'Company')).toHaveCount(0);
      await check(adminPage, testInfo);
      await adminPage.goto('/admin');
      const pages = ['Users', 'Companies', 'Audit log', 'Errors', 'Licence'];
      if (testInfo.project.use.isMobile) {
        // A phone begins with the list of these pages, each of which leads back to it.
        const list = adminPage.getByRole('list', { name: 'Pages of this instance' });
        await expect(list.getByRole('link')).toHaveCount(pages.length);
        for (const title of pages) {
          await list.getByRole('link', { name: title }).click();
          await expect(adminPage.getByRole('heading', { level: 1, name: title })).toBeVisible();
          await check(adminPage, testInfo);
          await adminPage.getByTestId('page-back').click();
        }
        await expect(list).toBeVisible();
        await check(adminPage, testInfo);
      } else {
        await expect(adminPage).toHaveURL(/\/admin\/users$/);
        const tabs = adminPage.getByTestId('place-tabs').getByRole('link');
        await expect(tabs).toHaveText(pages);
        for (const tab of pages) {
          await tabs.filter({ hasText: tab }).click();
          await expect(tabs.filter({ hasText: tab })).toHaveAttribute('aria-current', 'page');
          await check(adminPage, testInfo);
        }
      }
    } finally {
      await context.close();
      await rootApi.raw('DELETE', `/api/admin/users/${ivy.id}`);
      await rootApi.dispose();
    }
  });

  test('the bottom bar of a phone leads to the daily pages, and can install the app', async ({
    alicePage: page,
    appPath,
  }, testInfo) => {
    test.skip(!testInfo.project.use.isMobile, 'a wider screen has the sidebar');
    await page.goto(appPath('/inbox'));
    const bar = page.getByRole('navigation', { name: 'Main' });
    await expect(bar.getByRole('link', { name: 'Inbox' })).toHaveAttribute('aria-current', 'page');
    await bar.getByRole('link', { name: 'Conversations' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Conversations' })).toBeVisible();
    await bar.getByRole('link', { name: 'New conversation' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'New conversation' })).toBeVisible();
    // A screen of one thing has the way back in place of the bar.
    await expect(bar).toBeHidden();
    await page.getByTestId('page-back').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Conversations' })).toBeVisible();

    // A page opened from "More" closes it. Chromium makes its offer to install over HTTPS only: a test makes it.
    await page.evaluate(() => {
      const offer = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt: async () => document.body.setAttribute('data-asked', ''),
        userChoice: Promise.resolve({ outcome: 'accepted' }),
      });
      window.dispatchEvent(offer);
    });
    await bar.getByRole('button', { name: 'More' }).click();
    const more = page.getByRole('dialog', { name: 'More' });
    await expect(more.getByTestId('install-app')).toContainText('Install Tinfirm');
    await check(page, testInfo);
    await more.getByRole('button', { name: 'Install' }).click();
    await expect(page.locator('body[data-asked]')).toBeAttached();
    await expect(more.getByTestId('install-app')).toHaveCount(0);
    await more.getByRole('link', { name: 'Triggers' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Triggers' })).toBeVisible();
    await expect(more).toHaveCount(0);
  });

  test('the menu folds to its icons, and still leads everywhere', async ({
    adminPage: page,
    appPath,
  }, testInfo) => {
    test.skip(!!testInfo.project.use.isMobile, 'a phone has the bottom bar');
    await page.goto(appPath('/runner-hosts'));
    const company = nav(page, 'Company');
    await expect(company.getByRole('link', { name: 'Systems' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(
      page.getByTestId('place-tabs').getByRole('link', { name: 'Runner hosts' }),
    ).toHaveAttribute('aria-current', 'page');
    await page.getByRole('button', { name: 'Fold the menu' }).click();
    const rail = page.locator('[data-slot="sidebar-container"]');
    await expect.poll(async () => (await rail.boundingBox())!.width).toBe(60);
    await expect(company.getByRole('link', { name: 'Security' })).toBeVisible();
    await expectNoAxeViolations(page, testInfo);
    await company.getByRole('link', { name: 'Security' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Security' })).toBeVisible();
    await page.getByRole('button', { name: 'Unfold the menu' }).click();
    await expect.poll(async () => (await rail.boundingBox())!.width).toBe(224);
  });

  test.describe('the shell while a long page scrolls', () => {
    test.use({ persona: 'admin' });

    /** The page's body scrolled to its end, and how far that was. */
    async function scrollToEnd(page: import('@playwright/test').Page): Promise<number> {
      const body = page.getByTestId('page-body');
      await body.evaluate((e) => e.scrollTo(0, e.scrollHeight));
      await expect.poll(() => body.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
      return body.evaluate((e) => e.scrollTop);
    }

    test('the sidebar, and on a phone the bar, stay where they are', async ({
      page,
      appPath,
    }, testInfo) => {
      // The audit log of the seeded company is many pages tall.
      await page.goto(appPath('/audit'));
      await expect(page.getByRole('heading', { level: 1, name: 'Security' })).toBeVisible();
      await expect(page.getByTestId('audit-event').nth(10)).toBeVisible();
      const viewport = page.viewportSize()!;
      const scrolled = await scrollToEnd(page);
      expect(scrolled, 'the page is longer than the viewport').toBeGreaterThan(100);

      if (testInfo.project.use.isMobile) {
        // On a phone the bottom bar stays too; the company's pages are under its "More".
        const bar = (await page.getByTestId('phone-tabs').boundingBox())!;
        expect(Math.round(bar.y + bar.height)).toBe(viewport.height);
        await page.getByRole('button', { name: 'More', exact: true }).click();
        await expect(
          page.getByRole('navigation', { name: 'Company', exact: true }),
        ).toBeInViewport();
        return;
      }
      const sidebar = await page.locator('[data-slot="sidebar-container"]').boundingBox();
      expect(sidebar?.y).toBe(0);
      expect(sidebar!.y + sidebar!.height).toBeLessThanOrEqual(viewport.height);
      expect(sidebar!.height).toBe(viewport.height);
      await expect(
        page.getByRole('navigation', { name: 'Work', exact: true }).getByRole('link', {
          name: 'Inbox',
        }),
      ).toBeInViewport();
      // The sidebar's own items scroll inside it when they are taller than the viewport, and the page stays.
      const settings = page
        .getByRole('navigation', { name: 'Company', exact: true })
        .getByRole('link', { name: 'Settings' });
      await settings.scrollIntoViewIfNeeded();
      await expect(settings).toBeInViewport();
      expect(await page.getByTestId('page-body').evaluate((e) => e.scrollTop)).toBe(scrolled);
    });
  });
});
