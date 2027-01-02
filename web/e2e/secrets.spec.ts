import { expect, test } from './fixtures';
import { loginToFirstCompany } from './support';

/**
 * The company's secrets (the plan §6); needs the app's pages (`@app`). They are a section of
 * Settings (the plan §5), where this spec goes through the navigation.
 */
test.describe('secrets', { tag: '@app' }, () => {
  test('creates a write-only secret, then deletes it', async ({ page }) => {
    const name = `E2E_SECRET_${Date.now()}`;
    const value = `e2e-value-${Math.random().toString(36).slice(2)}`;

    await loginToFirstCompany(page);
    // Secrets are a section of Settings (the plan §5).
    await page
      .getByRole('navigation', { name: 'Company', exact: true })
      .getByRole('link', { name: 'Settings' })
      .click();
    await page
      .getByRole('navigation', { name: 'Sections of the settings' })
      .getByRole('link', { name: /Secrets/ })
      .click();
    await expect(page.getByRole('heading', { name: 'Secrets', exact: true })).toBeVisible();

    await page.getByTestId('new-secret').click();
    const dialog = page.getByTestId('new-secret-panel');
    await dialog.getByLabel('Name').fill(name);
    await dialog.getByLabel('What it is for').fill('Created by the Playwright suite');
    await dialog.getByLabel('Value').fill(value);
    await expect(dialog).toContainText('Nobody can read it again, you included.');
    await dialog.getByTestId('store-secret').click();
    await expect(dialog).toBeHidden();

    const row = page.getByRole('button', { name });
    await expect(row).toBeVisible();
    // The plaintext is never rendered anywhere.
    expect(await page.content()).not.toContain(value);

    // A reload shows the secret from the server, still without its value.
    await page.reload();
    await expect(row).toBeVisible();
    expect(await page.content()).not.toContain(value);

    // One opens with what is known of it, its version, and the way to delete it.
    await row.click();
    await expect(page.getByTestId('secret-facts')).toContainText('1');
    await page.getByTestId('delete-secret').click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: /^Delete/ })
      .click();
    await expect(row).toHaveCount(0);
  });
});
