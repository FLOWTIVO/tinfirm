import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { ModelAccessView, RunReviewSettings } from '../../../api/generated/models';
import { aModelAccess } from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
  submitForm,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { CallChecks } from './call-checks';

const BASE = '/api/companies/c1';
const SETTINGS = `${BASE}/run-review/settings`;

/** A company that never chose anything: no call is checked. */
const NONE: RunReviewSettings = {
  before: { rules: [], everyCall: false },
  after: {},
  modelsNotAllowed: [],
};

const companyKey = (overrides: Partial<ModelAccessView> = {}): ModelAccessView => ({
  ...aModelAccess({ models: ['claude-haiku-4-5', 'jev'], modelsOverridden: true, ...overrides }),
  principalId: undefined,
});

describe('CallChecks', () => {
  let fixture: ComponentFixture<CallChecks>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  async function open(
    settings: RunReviewSettings,
    options: { key?: ModelAccessView; unconfigured?: boolean } = {},
  ) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        notifier.provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(CallChecks);
    el = fixture.nativeElement;
    await settle();
    http.expectOne(SETTINGS).flush(settings);
    http.expectOne(`${BASE}/model-access/company-key`).flush(options.key ?? companyKey());
    const served = http.expectOne(`${BASE}/model-settings/models`);
    if (options.unconfigured) {
      served.flush(problem(409, 'GATEWAY_NOT_CONFIGURED'), { status: 409, statusText: 'Conflict' });
    } else {
      served.flush({
        models: ['claude-haiku-4-5', 'gpt-5.4', 'jev', 'clef'],
        hosting: [],
        withoutPrice: [],
        withoutPriceAllowed: [],
        decisionModels: ['clef', 'jev'],
      });
    }
    await settle();
    await fixture.whenStable();
  }

  const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid=${id}]`);
  const select = () => document.querySelector<HTMLSelectElement>('#checks-model')!;
  const options = () => Array.from(select().options).map((o) => [o.value, words(o)]);
  const changed = async () => {
    await settle();
    await fixture.whenStable();
  };
  type Part = 'decision' | 'before' | 'after';
  const row = (part: Part) => words(q(`open-${part}`));
  /** Opens one part's panel, once the one that is open is put away. */
  const openPart = async (part: Part) => {
    [...(q('choose-model')?.querySelectorAll('button') ?? [])]
      .find((b) => words(b) === 'Close')
      ?.click();
    await changed();
    q(`open-${part}`)!.click();
    await changed();
  };
  const choose = async (value: string) => {
    select().value = value;
    select().dispatchEvent(new Event('change'));
    await changed();
  };
  const everyCall = () => q('checks-every-call') as HTMLInputElement | null;
  const pick = async (id: 'checks-every-call' | 'checks-some-calls') => {
    q(id)!.click();
    await changed();
  };
  const sent = async () => {
    await settle();
    return http.expectOne({ method: 'PUT', url: SETTINGS });
  };
  const save = () => {
    submitForm(document.querySelector('#choose-model-form'));
    return sent();
  };
  const saved = async (req: Awaited<ReturnType<typeof sent>>) => {
    req.flush({ ...req.request.body, modelsNotAllowed: [] });
    await changed();
  };
  const on = (name: string) =>
    el.querySelector(`[data-rule=${name}] [role=switch]`)!.getAttribute('aria-checked') === 'true';

  afterEach(() => {
    http.verify();
    TestBed.resetTestingModule();
  });

  it('checks nothing at first, and saves each switch as it is pressed', async () => {
    await open(NONE);
    expect(['NEW_TOOL', 'SECRET', 'HIDDEN_TEXT'].map(on)).toEqual([false, false, false]);
    for (const part of ['decision', 'before', 'after'] as const) {
      expect(row(part)).toContain('None');
    }
    el.querySelector<HTMLElement>('[data-rule=HIDDEN_TEXT] [role=switch]')!.click();
    const first = await sent();
    expect(first.request.body).toEqual({
      before: { rules: ['HIDDEN_TEXT'], decisionModel: null, model: null, everyCall: false },
      after: { model: null },
    });
    await saved(first);
    expect(notify.success).toHaveBeenCalledWith('Saved', 'Tool calls are checked before they run.');
    el.querySelector<HTMLElement>('[data-rule=NEW_TOOL] [role=switch]')!.click();
    const second = await sent();
    expect(second.request.body.before.rules).toEqual(['NEW_TOOL', 'HIDDEN_TEXT']);
    await saved(second);
    expect(['NEW_TOOL', 'SECRET', 'HIDDEN_TEXT'].map(on)).toEqual([true, false, true]);
  });

  it('puts a switch back that the server refused', async () => {
    await open(NONE);
    el.querySelector<HTMLElement>('[data-rule=SECRET] [role=switch]')!.click();
    (await sent()).flush(problem(403, 'FORBIDDEN'), { status: 403, statusText: 'Forbidden' });
    await changed();
    expect(words(q('checks-error'))).toBe('Only owners and admins can change this.');
    expect(on('SECRET')).toBe(false);
  });

  it('offers each part the models that can do it', async () => {
    await open(NONE);
    await openPart('decision');
    expect(options()).toEqual([
      ['', 'None'],
      ['jev', 'jev'],
    ]);
    await openPart('before');
    expect(options()).toEqual([
      ['', 'None'],
      ['claude-haiku-4-5', 'claude-haiku-4-5'],
    ]);
    await openPart('after');
    expect(options()).toEqual([
      ['', 'None'],
      ['claude-haiku-4-5', 'claude-haiku-4-5'],
      ['jev', 'jev (decision model)'],
    ]);
    await choose('claude-haiku-4-5');
    expect(everyCall()).toBeNull();
    const put = await save();
    expect(put.request.body.after).toEqual({ model: 'claude-haiku-4-5' });
    // A second press while it saves asks nothing.
    submitForm(document.querySelector('#choose-model-form'));
    await saved(put);
    expect(notify.success).toHaveBeenCalledWith('Saved', 'Tool calls are checked after they ran.');
    expect(q('choose-model')).toBeNull();
    expect(row('after')).toContain('claude-haiku-4-5');
  });

  it('leaves nothing of a model behind that is taken away', async () => {
    await open({
      ...NONE,
      before: { rules: [], model: 'claude-haiku-4-5', everyCall: true },
    });
    expect(row('before')).toContain('claude-haiku-4-5, every call');
    await openPart('before');
    await choose('');
    expect(everyCall()).toBeNull();
    const put = await save();
    expect(put.request.body.before).toEqual({
      rules: [],
      decisionModel: null,
      model: null,
      everyCall: false,
    });
    put.flush(NONE);
    await changed();
    expect(notify.success).toHaveBeenCalledWith('Saved', 'No tool call is checked.');
  });

  it('asks a decision model first, and the AI model about what it flags', async () => {
    await open({
      ...NONE,
      before: { rules: ['NEW_TOOL'], model: 'claude-haiku-4-5', everyCall: false },
    });
    expect(row('before')).toContain('claude-haiku-4-5, only calls that fail a check');

    // It looks at every call unless told otherwise, and the AI model again at what does not pass.
    await openPart('decision');
    await choose('jev');
    expect(everyCall()!.checked).toBe(true);
    expect(words(q('checks-help'))).toBe('The AI model looks again at what it finds suspicious.');
    const both = await save();
    expect(both.request.body.before).toEqual({
      rules: ['NEW_TOOL'],
      decisionModel: 'jev',
      model: 'claude-haiku-4-5',
      everyCall: true,
    });
    await saved(both);
    expect(row('decision')).toContain('jev, every call');
    expect(row('before')).toContain('claude-haiku-4-5, a second look');
    await openPart('before');
    expect(everyCall()).toBeNull();
    expect(words(q('checks-help'))).toBe(
      'It looks again at a call that fails a check or that the decision model finds suspicious. A person is asked only if it finds the call suspicious too.',
    );

    // Alone, it has no second opinion.
    await choose('');
    expect(words(q('checks-help'))).toBe(
      'Without one, a person is asked about every call the decision model finds suspicious.',
    );
    await openPart('decision');
    await pick('checks-some-calls');
    const some = await save();
    expect(some.request.body.before).toEqual({
      rules: ['NEW_TOOL'],
      decisionModel: 'jev',
      model: 'claude-haiku-4-5',
      everyCall: false,
    });
    await saved(some);
  });

  it('does not leave an AI model at every call when the decision model goes', async () => {
    await open({
      ...NONE,
      before: {
        rules: ['NEW_TOOL'],
        decisionModel: 'jev',
        model: 'claude-haiku-4-5',
        everyCall: true,
      },
    });
    await openPart('decision');
    await choose('');
    const put = await save();
    expect(put.request.body.before.everyCall).toBe(false);
    await saved(put);
    expect(row('before')).toContain('claude-haiku-4-5, only calls that fail a check');
  });

  it('says how to add a decision model when the key allows none', async () => {
    await open(NONE, { key: companyKey({ models: ['claude-haiku-4-5'] }) });
    await openPart('decision');
    expect(select().disabled).toBe(true);
    expect(words(q('checks-help'))).toBe('The company key allows none yet. How to add one');
  });

  it('refuses a model before a call that nothing would ever show a call', async () => {
    await open({ ...NONE, before: { rules: ['SECRET'], decisionModel: 'jev', everyCall: false } });
    el.querySelector<HTMLElement>('[data-rule=SECRET] [role=switch]')!.click();
    await changed();
    expect(words(q('checks-error'))).toBe(
      'The model before a call would never be asked. Keep a check on, or let the model look at every call.',
    );
    // The switch is as it was.
    expect(on('SECRET')).toBe(true);
    await openPart('decision');
    await pick('checks-every-call');
    await saved(await save());
    el.querySelector<HTMLElement>('[data-rule=SECRET] [role=switch]')!.click();
    await saved(await sent());
    expect(q('checks-error')).toBeNull();
    expect(on('SECRET')).toBe(false);
  });

  it('says why nobody asks a model: the key no longer allows it', async () => {
    await open({ ...NONE, after: { model: 'gpt-5.4' }, modelsNotAllowed: ['gpt-5.4'] });
    expect(words(q('checks-warning'))).toBe(
      'The company key no longer allows gpt-5.4, so nobody asks it. Choose another model, or widen the key’s models.',
    );
    await openPart('after');
    expect(options()[1]).toEqual(['gpt-5.4', 'gpt-5.4 (not offered now)']);
  });

  it('says why a model gave no answer', async () => {
    await open({
      ...NONE,
      before: { rules: ['NEW_TOOL'], decisionModel: 'jev', everyCall: false },
      lastFailure: {
        at: '2026-12-31T05:00:00Z',
        model: 'jev',
        code: 'BUDGET_SPENT',
        detail: 'The company’s own key’s budget is spent',
      },
    });
    expect(words(q('checks-warning'))).toMatch(
      /^jev gave no answer on .+\. The company’s own key’s budget is spent$/,
    );
  });

  it('offers no model without a gateway, and shows a refusal', async () => {
    await open(
      { ...NONE, after: { model: 'claude-haiku-4-5' }, modelsNotAllowed: ['claude-haiku-4-5'] },
      { key: companyKey({ gatewayConfigured: false, models: [] }), unconfigured: true },
    );
    await openPart('before');
    expect(select().disabled).toBe(true);
    expect(words(q('choose-model'))).toContain(
      'Set up the model gateway under Models and spend to choose a model.',
    );
    // The model chosen before can still be taken away.
    await openPart('after');
    expect(select().disabled).toBe(false);
    await choose('');
    const put = await save();
    expect(put.request.body.after).toEqual({ model: null });
    put.flush(problem(403, 'FORBIDDEN'), { status: 403, statusText: 'Forbidden' });
    await changed();
    expect(words(q('checks-model-error'))).toBe('Only owners and admins can change this.');
    expect(q('choose-model')).not.toBeNull();
  });
});
