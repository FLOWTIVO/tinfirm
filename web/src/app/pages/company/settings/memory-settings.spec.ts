import type { MemorySettings, ModelAccessView } from '../../../api/generated/models';
import { aModelAccess } from '../../../testing/fixtures';
import { closePage, type OpenPage } from '../../../testing/open-page';
import { Refuse } from '../../../testing/serve';
import { openSection } from '../../../testing/settings-section';
import { submitForm } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { MemorySettingsSection } from './memory-settings';

const BASE = '/api/companies/c1';
const PUT = `PUT ${BASE}/memory-settings`;

/** The company's own key (ADR-0065), which allows the haiku model only. */
const companyKey = (overrides: Partial<ModelAccessView> = {}): ModelAccessView => ({
  ...aModelAccess({ models: ['claude-haiku-4-5'], modelsOverridden: true, ...overrides }),
  principalId: undefined,
});

describe('MemorySettingsSection', () => {
  let page: OpenPage<MemorySettingsSection>;

  const open = async (memory: MemorySettings, key = companyKey()) => {
    page = await openSection(MemorySettingsSection, 'memory', {
      [`GET ${BASE}/memory-settings`]: memory,
      [`GET ${BASE}/model-access/company-key`]: key,
      [`GET ${BASE}/model-settings/models`]: key.gatewayConfigured
        ? {
            models: ['claude-haiku-4-5', 'claude-sonnet-4-5', 'gpt-5.4'],
            hosting: [],
            withoutPrice: [],
            withoutPriceAllowed: [],
            decisionModels: [],
          }
        : new Refuse(409, 'GATEWAY_NOT_CONFIGURED'),
    });
  };
  const select = () => page.el.querySelector<HTMLSelectElement>('#memory-model')!;
  const options = () => [...select().options].map((o) => [o.value, words(o)]);
  const choose = async (value: string) => {
    select().value = value;
    select().dispatchEvent(new Event('change'));
    await page.answer();
  };
  const submit = async (routes: Parameters<typeof page.answer>[0]) => {
    submitForm(page.el.querySelector('#memory-settings-form'));
    return page.answer(routes);
  };

  afterEach(() => closePage(page));

  it('chooses a model the company key allows, and saves it', async () => {
    await open({ compactionModelAllowed: false });
    expect(options()).toEqual([
      ['', 'None'],
      ['claude-haiku-4-5', 'claude-haiku-4-5'],
    ]);
    expect(page.find('memory-save')).toBeNull();
    expect(page.find('company-budget')?.getAttribute('href')).toBe('/c/c1/budgets?open=company');

    await choose('claude-haiku-4-5');
    expect(words(page.find('unsaved-changes'))).toBe('Not saved yet: the model');
    const [put] = await submit({
      [PUT]: { compactionModel: 'claude-haiku-4-5', compactionModelAllowed: true },
    });
    expect(put.request.body).toEqual({ compactionModel: 'claude-haiku-4-5' });
    expect(page.notify.success).toHaveBeenCalledWith(
      'Saved',
      'claude-haiku-4-5 tidies agents’ memories.',
    );
    expect(page.find('memory-save')).toBeNull();
  });

  it('says when the company key no longer allows the model, or its budget is spent', async () => {
    await open(
      { compactionModel: 'gpt-5.4', compactionModelAllowed: false },
      companyKey({ keyStatus: 'BUDGET_SPENT' }),
    );
    expect(options()[1]).toEqual(['gpt-5.4', 'gpt-5.4 (not offered now)']);
    expect([...page.el.querySelectorAll('[data-testid=memory-warning]')].map(words)).toEqual([
      'The company key no longer allows gpt-5.4: memories are only cleared of duplicates until you choose another model or widen the key’s models.',
      'The company key’s budget is spent: memories are only cleared of duplicates until it resets.',
    ]);
  });

  it('goes back to duplicates only, and shows a refusal in plain words', async () => {
    await open({ compactionModel: 'claude-haiku-4-5', compactionModelAllowed: true });
    await choose('');
    const [put] = await submit({ [PUT]: new Refuse(400, 'MODEL_NOT_ALLOWED') });
    expect(put.request.body).toEqual({ compactionModel: null });
    expect(words(page.find('memory-error'))).toBe(
      'The company key does not allow this model. Widen its models first.',
    );
    await page.click(page.find('discard-changes'));
    expect(select().value).toBe('claude-haiku-4-5');
    expect(page.find('memory-error')).toBeNull();
  });

  it('waits for the model gateway', async () => {
    await open(
      { compactionModelAllowed: false },
      companyKey({ gatewayConfigured: false, keyStatus: undefined }),
    );
    expect(select().disabled).toBe(true);
    expect(words(page.find('memory-served-note'))).toBe(
      'Set up the model gateway under Models first.',
    );
  });
});
