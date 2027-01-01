import type { AllowedModelWithoutPrice, ModelHostingEntry } from '../../../api/generated/models';
import {
  allowanceWords,
  modelNameError,
  modelRows,
  type ModelRow,
  modelWords,
  needsAdmin,
  suggestionWords,
} from './model-rows';

const allowed = (model: string, by: string | null = 'Jana'): AllowedModelWithoutPrice => ({
  model,
  allowedAt: '2026-10-01T09:00:00Z',
  allowedByName: by,
});

const hosting = (model: string, overrides: Partial<ModelHostingEntry> = {}): ModelHostingEntry => ({
  model,
  served: true,
  effective: 'CLOUD',
  hosting: null,
  suggestedFrom: [],
  ...overrides,
});

function aRow(overrides: Partial<ModelRow> = {}): ModelRow {
  return {
    model: 'llama-3.3',
    prefix: false,
    served: true,
    hosting: null,
    effective: 'CLOUD',
    matchedBy: null,
    suggested: null,
    suggestedFrom: [],
    price: 'PRICED',
    allowed: null,
    ...overrides,
  };
}

describe('the rows of Models', () => {
  it('has every model the gateway lists, and every name an admin confirmed or allowed', () => {
    const rows = modelRows({
      served: ['b-free', 'a-priced', 'c-free'],
      withoutPrice: ['c-free', 'b-free'],
      allowed: [allowed('c-free'), allowed('a-priced'), allowed('openrouter/new')],
      hosting: [
        hosting('ollama/*', { served: false, hosting: 'SELF_HOSTED', effective: 'SELF_HOSTED' }),
        hosting('a-priced', { suggested: 'CLOUD' }),
      ],
    });
    // The prefixes stand after the models.
    expect(rows.map((row) => [row.model, row.price, row.allowed !== null, row.prefix])).toEqual([
      ['a-priced', 'PRICED', true, false],
      ['b-free', 'REFUSED', false, false],
      ['c-free', 'ALLOWED', true, false],
      ['openrouter/new', 'ALLOWED', true, false],
      ['ollama/*', 'UNKNOWN', false, true],
    ]);
  });

  it.each<[string, Partial<ModelRow>, boolean, string | null, string]>([
    ['the gateway says it is a cloud', { suggested: 'CLOUD' }, false, null, 'Cloud'],
    [
      'nobody said where, and the gateway names its own host',
      { suggested: 'SELF_HOSTED' },
      true,
      'Where does it run?',
      'Counts as cloud until you say',
    ],
    ['nobody said where', {}, true, 'Where does it run?', 'Counts as cloud until you say'],
    [
      'an admin said where',
      { hosting: 'PRIVATE_CLOUD', effective: 'PRIVATE_CLOUD' },
      false,
      null,
      'Private cloud · may read confidential systems',
    ],
    [
      'a prefix said where',
      { matchedBy: 'ollama/*', effective: 'SELF_HOSTED' },
      false,
      null,
      'Self-hosted · may read restricted systems',
    ],
    [
      'no price',
      { price: 'REFUSED', suggested: 'CLOUD' },
      true,
      'No price, so agents can’t use it',
      '',
    ],
    [
      'used without one',
      { price: 'ALLOWED', suggested: 'CLOUD' },
      false,
      null,
      'Cloud · used without a price',
    ],
    [
      'a prefix',
      {
        prefix: true,
        served: false,
        price: 'UNKNOWN',
        hosting: 'SELF_HOSTED',
        effective: 'SELF_HOSTED',
      },
      false,
      null,
      'Self-hosted · may read restricted systems · your own entry, for every model it begins',
    ],
  ])('says what needs an admin first: %s', (_, overrides, needs, state, note) => {
    const row = aRow(overrides);
    expect(needsAdmin(row)).toBe(needs);
    expect(modelWords(row).state?.text ?? null).toBe(state);
    expect(modelWords(row).note).toBe(note);
  });

  it('says what the gateway suggests, and from what', () => {
    expect(
      suggestionWords(
        aRow({ suggested: 'SELF_HOSTED', suggestedFrom: ['hosted_vllm at 10.0.4.2: Self-hosted'] }),
      ),
    ).toBe('Your gateway suggests Self-hosted (hosted_vllm at 10.0.4.2: Self-hosted).');
    expect(suggestionWords(aRow())).toBe('');
  });

  it.each<[string, Partial<ModelRow>, string]>([
    [
      'refused',
      { price: 'REFUSED' },
      'The gateway has none for it, so its turns count as $0 on every budget.',
    ],
    [
      'allowed',
      { price: 'ALLOWED', allowed: allowed('llama-3.3') },
      'The gateway has none for it, so its turns count as $0 on every budget. Allowed by Jana on 1 Oct.',
    ],
    [
      'priced since',
      { allowed: allowed('llama-3.3', null) },
      'It has a price now, so budgets limit it. Allowed on 1 Oct.',
    ],
    [
      'not listed',
      { price: 'ALLOWED', served: false, allowed: allowed('openrouter/new') },
      'The gateway does not list it, so its turns count as $0 while it has no price. Allowed by Jana on 1 Oct.',
    ],
  ])('says what using it without a price means: %s', (_, overrides, text) => {
    expect(allowanceWords(aRow(overrides))).toBe(text);
  });
});

describe('modelNameError', () => {
  it.each`
    name               | error
    ${'llama-3.3'}     | ${null}
    ${'ollama/*'}      | ${null}
    ${' '}             | ${'Name a model, or a prefix ending in *.'}
    ${'*'}             | ${'A prefix needs at least one character before the *.'}
    ${'two words'}     | ${'A model name has no spaces.'}
    ${'ol*lama'}       | ${'A * may only end a prefix (ollama/*).'}
    ${'x'.repeat(201)} | ${'At most 200 characters.'}
  `('$name: $error', ({ name, error }) => {
    expect(modelNameError(name)).toBe(error);
  });
});
