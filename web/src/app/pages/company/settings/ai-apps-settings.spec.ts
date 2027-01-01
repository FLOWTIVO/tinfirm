import type { AiApp, AiAppPolicy } from '../../../api/generated/models';
import { closePage, type OpenPage, overlay } from '../../../testing/open-page';
import { Refuse } from '../../../testing/serve';
import { openSection } from '../../../testing/settings-section';
import { submitForm, typeInto } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { AiAppsSettingsSection, parseAppAddress, TOKENS } from './ai-apps-settings';

const POLICY = '/api/companies/c1/ai-apps/policy';
const CLAUDE = 'https://claude.ai/oauth/client.json';

const claude = (chosen = false): AiApp => ({
  clientId: CLAUDE,
  name: 'Claude',
  domain: 'claude.ai',
  members: 3,
  chosen,
});
const inspector = (chosen = false): AiApp => ({
  clientId: 'mcp-inspector',
  name: 'MCP Inspector',
  domain: null,
  members: 1,
  chosen,
});
const tokens = (chosen = false): AiApp => ({
  clientId: TOKENS,
  name: 'Personal access tokens',
  chosen,
});

function policy(overrides: Partial<AiAppPolicy> = {}): AiAppPolicy {
  return {
    shown: 'NONE',
    restrictedToo: false,
    apps: [claude(), inspector(), tokens()],
    version: 0,
    ...overrides,
  };
}

describe('AiAppsSettingsSection', () => {
  let page: OpenPage<AiAppsSettingsSection>;

  const open = async (saved: AiAppPolicy) => {
    page = await openSection(AiAppsSettingsSection, 'ai-apps', { [`GET ${POLICY}`]: saved });
  };
  const input = (selector: string) => page.el.querySelector<HTMLInputElement>(`input${selector}`);
  const choice = (value: string) => input(`[data-choice="${value}"]`)!;
  const app = (clientId: string) => input(`[data-app="${clientId}"]`)!;
  const save = () => page.find<HTMLButtonElement>('ai-apps-save');
  const submit = (routes: Parameters<typeof page.answer>[0]) => {
    submitForm(page.el.querySelector('#ai-apps-form'));
    return page.answer(routes);
  };

  afterEach(() => closePage(page));

  it('shows them to no app until an admin says so, and then only to the chosen ones', async () => {
    await open(policy());
    expect(choice('NONE').checked).toBe(true);
    expect(page.el.querySelectorAll('input[data-app]')).toHaveLength(0);
    expect(save()).toBeNull();

    await page.click(choice('CHOSEN'));
    expect(page.el.textContent).toContain('Apps that see them');
    expect(words(app(CLAUDE).closest('label'))).toBe('Claude 3 members · claude.ai');
    expect(words(app('mcp-inspector').closest('label'))).toContain('1 member · mcp-inspector');
    expect(words(app(TOKENS).closest('label'))).toContain('Any client that signs in with a token');
    // Nothing chosen yet: nothing to save.
    expect(save()!.disabled).toBe(true);
    expect(words(page.find('unsaved-changes'))).toBe('Choose at least one app first');

    await page.click(app(CLAUDE));
    const [req] = await submit({
      [`PUT ${POLICY}`]: policy({
        shown: 'CHOSEN',
        apps: [claude(true), inspector(), tokens()],
        version: 1,
      }),
    });
    expect(req.request.body).toEqual({
      shown: 'CHOSEN',
      restrictedToo: false,
      clientIds: [CLAUDE],
      version: 0,
    });
    expect(save()).toBeNull();
    expect(app(CLAUDE).checked).toBe(true);
    expect(page.notify.success).toHaveBeenCalledWith(
      'AI apps saved',
      'Claude sees confidential ones',
    );
  });

  it('never carries what is ticked over to the opposite choice', async () => {
    await open(
      policy({ shown: 'CHOSEN', apps: [claude(true), inspector(), tokens()], version: 1 }),
    );
    await page.click(choice('ALL_BUT_CHOSEN'));
    expect(page.el.textContent).toContain('Apps that don’t');
    expect(app(CLAUDE).checked).toBe(false);

    await page.click(app(TOKENS));
    await page.click(page.el.querySelector('#ai-apps-restricted'));
    expect(words(page.find('unsaved-changes'))).toBe(
      'Not saved yet: who sees them, the apps, restricted ones',
    );
    // Another admin was first: the page reads the policy again and says so.
    const [req] = await submit({
      [`PUT ${POLICY}`]: new Refuse(409, 'SETTINGS_CHANGED'),
      [`GET ${POLICY}`]: policy({ version: 2 }),
    });
    expect(req.request.body).toEqual({
      shown: 'ALL_BUT_CHOSEN',
      restrictedToo: true,
      clientIds: [TOKENS],
      version: 1,
    });
    expect(choice('NONE').checked).toBe(true);
    expect(words(page.find('ai-apps-error'))).toContain('Someone changed this meanwhile');
  });

  it('adds an app by its address, and forgets it when the change is discarded', async () => {
    const address = 'https://chatgpt.com/oauth/client.json';
    const add = async (text: string) => {
      typeInto(overlay()!.querySelector('#ai-app-address'), text);
      await page.answer();
      submitForm(overlay()!.querySelector('#ai-app-form'));
      await page.answer();
    };
    await open(policy({ shown: 'ALL_BUT_CHOSEN', version: 1 }));
    await page.click(page.find('ai-app-new'));
    await add('chatgpt.com');
    expect(words(page.find('ai-app-panel'))).toContain('An https address with a path');

    await add(` ${address} `);
    expect(page.find('ai-app-panel')).toBeNull();
    expect(app(address).checked).toBe(true);
    expect(words(app(address).closest('label'))).toContain('Nobody connected it · chatgpt.com');

    await page.click(page.find('discard-changes'));
    expect(app(address)).toBeNull();
    expect(save()).toBeNull();
  });
});

describe('parseAppAddress', () => {
  it('takes an https address with a path, as the app gives it', () => {
    expect(parseAppAddress(` ${CLAUDE} `)).toBe(CLAUDE);
    for (const text of [
      'claude.ai',
      'http://claude.ai/client.json',
      'https://claude.ai',
      'https://Claude.ai/client.json',
      'https://me@claude.ai/client.json',
      'https://claude.ai/client.json#x',
    ]) {
      expect(parseAppAddress(text)).toBeNull();
    }
  });
});
