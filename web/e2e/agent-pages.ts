import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures';

/**
 * The agent's pages as their specs use them (ADR-0146): on a computer the sections of the editor stand beside what
 * they open, on a phone each is a screen of its own with a way back.
 */

/** Goes back on a phone from what stands over the page's index: a system of the agent, then its section. */
async function backToIndex(page: Page): Promise<void> {
  for (const part of ['system', 'tab']) {
    if (new URL(page.url()).searchParams.has(part)) {
      await page.getByTestId('page-back').click();
      await expect(page).not.toHaveURL((url) => url.searchParams.has(part));
    }
  }
}

/** Opens a section of the agent editor; answers what shows it. */
export async function openEditorSection(
  page: Page,
  section: 'who' | 'instructions' | 'skills' | 'reach' | 'sharing' | 'runs',
): Promise<Locator> {
  await expect(page.getByTestId('agent-editor')).toBeVisible();
  const row = page.getByTestId('section-index').locator(`[data-section=${section}]`);
  if (!(await row.isVisible())) await backToIndex(page);
  await row.click();
  const shown = page.getByTestId(`editor-${section}`);
  await expect(shown).toBeVisible();
  return shown;
}

/** Adds one of the company's systems to the agent, in "What it may use"; answers what shows its tools. */
export async function addEditorSystem(page: Page, systemId: string): Promise<Locator> {
  await page.getByTestId('add-system').click();
  await page.locator(`[data-add-system="${systemId}"]`).click();
  await expect(page.getByTestId('system-picker')).toHaveCount(0);
  return editorSystem(page, systemId);
}

/** The tools and repositories of one of the agent's systems, in "What it may use", opened where they are folded. */
export async function editorSystem(page: Page, systemId: string): Promise<Locator> {
  const section = page.getByTestId('editor-reach');
  if (new URL(page.url()).searchParams.get('system') === systemId) return section;
  const system = section.locator(`[data-system="${systemId}"]`);
  const toggle = system.locator(`#system-toggle-${systemId}`);
  if ((await toggle.count()) === 0) {
    await system.getByRole('button').first().click();
    await expect(page).toHaveURL((url) => url.searchParams.get('system') === systemId);
    return section;
  }
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  return system;
}

/** Sets what the agent may do with a tool, from its menu, on a phone its sheet. */
export async function chooseToolMode(
  page: Page,
  tool: Locator,
  mode: 'ALLOW' | 'ASK' | 'TWO',
): Promise<void> {
  await tool.getByTestId('tool-choice').click();
  await page.getByTestId(`choose-${mode}`).click();
  await expect(tool.locator('app-editor-tool-choice')).toHaveAttribute('data-mode', mode);
  await expect(page.getByTestId('tool-choices')).toHaveCount(0);
}
