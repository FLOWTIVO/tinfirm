import type { AssistantSettings } from '../../../api/generated/models';
import { aModelAccess } from '../../../testing/fixtures';
import { closePage, type OpenPage } from '../../../testing/open-page';
import { Refuse } from '../../../testing/serve';
import { openSection } from '../../../testing/settings-section';
import { submitForm, typeInto } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { AssistantSettingsSection, parseCap } from './assistant-settings';

const BASE = '/api/companies/c1';
const PUT = `PUT ${BASE}/assistant`;

const settings = (overrides: Partial<AssistantSettings> = {}): AssistantSettings => ({
  enabled: true,
  dailyCapUsd: 2,
  spentTodayUsd: 0,
  state: 'READY',
  agentId: 'setup1',
  ...overrides,
});

describe('AssistantSettingsSection', () => {
  let page: OpenPage<AssistantSettingsSection>;

  const open = async (assistant: AssistantSettings) => {
    page = await openSection(AssistantSettingsSection, 'assistant', {
      [`GET ${BASE}/assistant`]: assistant,
      [`GET ${BASE}/model-access/company-key`]: {
        ...aModelAccess({ models: ['claude-haiku-4-5'], modelsOverridden: true }),
        principalId: undefined,
      },
      [`GET ${BASE}/model-settings/models`]: {
        models: ['claude-haiku-4-5', 'gpt-5.4'],
        hosting: [],
        withoutPrice: [],
        withoutPriceAllowed: [],
        decisionModels: [],
      },
    });
  };
  const cap = () => page.el.querySelector<HTMLInputElement>('#assistant-cap')!;
  const offered = () => page.el.querySelector<HTMLButtonElement>('#assistant-enabled')!;
  const type = async (value: string) => {
    typeInto(cap(), value);
    await page.answer();
  };
  const choose = async (model: string) => {
    const select = page.el.querySelector<HTMLSelectElement>('#assistant-model')!;
    select.value = model;
    select.dispatchEvent(new Event('change'));
    await page.answer();
  };
  const submit = async (routes: Parameters<typeof page.answer>[0]) => {
    submitForm(page.el.querySelector('#assistant-settings-form'));
    return page.answer(routes);
  };

  afterEach(() => closePage(page));

  it('shows what is saved, and saves a cap and a model from its foot', async () => {
    await open(settings());
    expect(cap().value).toBe('2');
    expect(page.find('assistant-save')).toBeNull();
    expect(page.find('assistant-agent')?.getAttribute('href')).toBe('/c/c1/agents/setup1');

    await type('5');
    await choose('claude-haiku-4-5');
    expect(words(page.find('unsaved-changes'))).toBe('Not saved yet: the daily cap, the model');
    expect(page.el.textContent).toContain('Was $2');

    const [put] = await submit({ [PUT]: settings({ dailyCapUsd: 5, model: 'claude-haiku-4-5' }) });
    expect(put.request.body).toEqual({ enabled: true, model: 'claude-haiku-4-5', dailyCapUsd: 5 });
    expect(page.notify.success).toHaveBeenCalledWith('Saved', 'Offered, $5 a day each');
    expect(page.find('assistant-save')).toBeNull();
  });

  it('refuses a cap it cannot read, and shows the server’s refusal', async () => {
    await open(settings());
    await type('12.345');
    expect(page.el.textContent).toContain('A number from 0 to 1000, with at most two decimals.');
    expect(page.find<HTMLButtonElement>('assistant-save')!.disabled).toBe(true);
    expect(await submit({})).toEqual([]);

    await type('3');
    await submit({ [PUT]: new Refuse(400, 'MODEL_NOT_ALLOWED') });
    expect(words(page.find('assistant-error'))).toBe(
      'The company key does not allow this model. Widen its models first.',
    );
  });

  it('switches it off at once, with the saved cap and model, and keeps what is typed', async () => {
    await open(settings({ model: 'claude-haiku-4-5' }));
    await type('7');
    const [put] = await page.click(offered(), {
      [PUT]: settings({ enabled: false, state: 'OFF', model: 'claude-haiku-4-5' }),
    });
    expect(put.request.body).toEqual({
      enabled: false,
      model: 'claude-haiku-4-5',
      dailyCapUsd: 2,
    });
    expect(page.notify.success).toHaveBeenCalledWith('Setup assistant off', 'Off');
    expect(offered().ariaChecked).toBe('false');
    expect(cap().value).toBe('7');

    await page.click(page.find('discard-changes'));
    expect(cap().value).toBe('2');
    expect(page.find('assistant-save')).toBeNull();
  });

  it('puts the switch back when the change is refused', async () => {
    await open(settings());
    await page.click(offered(), { [PUT]: new Refuse(500, 'INTERNAL') });
    expect(offered().ariaChecked).toBe('true');
    expect(page.find('assistant-error')).not.toBeNull();
  });

  it('says while the assistant is still being made', async () => {
    await open(settings({ state: 'NO_AGENT', agentId: null as unknown as undefined }));
    expect(page.el.textContent).toContain('still making the assistant');
    expect(page.find('assistant-agent')).toBeNull();
  });
});

describe('parseCap', () => {
  it.each([
    ['2,5', 2.5],
    ['0', 0],
    ['1000', 1000],
    ['1001', null],
    ['-1', null],
    ['', null],
    ['2.505', null],
  ])('reads %s as %s', (text, value) => {
    expect(parseCap(text)).toBe(value);
  });
});
