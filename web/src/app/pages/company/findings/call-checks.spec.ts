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

  const q = (id: string) => el.querySelector<HTMLElement>(`[data-testid=${id}]`);
  const select = (id: string) => el.querySelector<HTMLSelectElement>(`#checks-${id}`);
  const options = (id: string) => Array.from(select(id)!.options).map((o) => [o.value, words(o)]);
  const changed = async () => {
    await settle();
    await fixture.whenStable();
  };
  const choose = async (id: string, value: string) => {
    select(id)!.value = value;
    select(id)!.dispatchEvent(new Event('change'));
    await changed();
  };
  const tick = async (box: HTMLInputElement) => {
    box.click();
    await changed();
  };
  const rule = (name: string) => el.querySelector<HTMLInputElement>(`[data-rule=${name}]`)!;
  const save = async () => {
    submitForm(el.querySelector('form'));
    await settle();
    return http.expectOne({ method: 'PUT', url: SETTINGS });
  };

  afterEach(() => http.verify());

  it('checks nothing at first, and takes static checks and a model for each part', async () => {
    await open(NONE);
    expect(Array.from(el.querySelectorAll('h3')).map((h) => words(h))).toEqual([
      'Before a tool call',
      'After a tool call',
    ]);
    expect(el.querySelectorAll('input:checked')).toHaveLength(0);
    expect(options('decision')).toEqual([
      ['', 'None'],
      ['jev', 'jev'],
    ]);
    expect(options('before')).toEqual([
      ['', 'None'],
      ['claude-haiku-4-5', 'claude-haiku-4-5'],
    ]);
    expect(options('after')).toEqual([
      ['', 'None'],
      ['claude-haiku-4-5', 'claude-haiku-4-5'],
      ['jev', 'jev (decision model)'],
    ]);
    expect(q('checks-every-call')).toBeNull();
    expect(q('save-checks')).toBeNull();

    await tick(rule('HIDDEN_TEXT'));
    await tick(rule('NEW_TOOL'));
    await choose('before', 'claude-haiku-4-5');
    expect(words(q('checks-before-help'))).toBe(
      'It looks only at calls that fail a static check, a few seconds each, and lets an ordinary one run.',
    );
    await tick(q('checks-every-call') as HTMLInputElement);
    expect(words(q('checks-before-help'))).toBe(
      'Every call waits for it, a few seconds each time.',
    );
    await choose('after', 'claude-haiku-4-5');

    const put = await save();
    expect(put.request.body).toEqual({
      before: {
        rules: ['NEW_TOOL', 'HIDDEN_TEXT'],
        decisionModel: null,
        model: 'claude-haiku-4-5',
        everyCall: true,
      },
      after: { model: 'claude-haiku-4-5' },
    });
    // A second press while it saves asks nothing.
    submitForm(el.querySelector('form'));
    put.flush({ ...put.request.body, modelsNotAllowed: [] });
    await changed();
    expect(notify.success).toHaveBeenCalledWith(
      'Saved',
      'Tool calls are checked before they run and after.',
    );
    expect(q('save-checks')).toBeNull();
  });

  it('leaves nothing of a model behind that is taken away', async () => {
    await open({
      ...NONE,
      before: { rules: [], model: 'claude-haiku-4-5', everyCall: true },
    });
    await choose('before', '');
    expect(q('checks-every-call')).toBeNull();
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
    expect(words(q('checks-decision-help'))).toBe(
      'It answers yes or no in a fraction of a second, so it can check every call.',
    );

    // It looks at every call unless told otherwise, and the AI model again at what does not pass.
    await choose('decision', 'jev');
    const everyCall = () => q('checks-every-call') as HTMLInputElement;
    expect(everyCall().checked).toBe(true);
    expect(el.querySelectorAll('[data-testid=checks-every-call]')).toHaveLength(1);
    expect(words(q('checks-decision-help'))).toBe(
      'Every call waits for it, a fraction of a second each time.',
    );
    expect(words(q('checks-before-help'))).toBe(
      'It looks again at a call that fails a static check or that the decision model finds suspicious. A person is asked only if it finds the call suspicious too.',
    );
    const both = await save();
    expect(both.request.body.before).toEqual({
      rules: ['NEW_TOOL'],
      decisionModel: 'jev',
      model: 'claude-haiku-4-5',
      everyCall: true,
    });
    both.flush({ ...both.request.body, modelsNotAllowed: [] });
    await changed();

    await tick(everyCall());
    expect(words(q('checks-decision-help'))).toBe(
      'It looks only at calls that fail a static check, a fraction of a second each, and lets an ordinary one run.',
    );
    expect(words(q('checks-before-help'))).toBe(
      'It looks again at a call that the decision model finds suspicious. A person is asked only if it finds the call suspicious too.',
    );

    // Alone, it has no second opinion.
    await choose('before', '');
    expect(words(q('checks-before-help'))).toBe(
      'Without one, a person is asked about every call the decision model finds suspicious.',
    );
    const alone = await save();
    expect(alone.request.body.before).toEqual({
      rules: ['NEW_TOOL'],
      decisionModel: 'jev',
      model: null,
      everyCall: false,
    });
    alone.flush({ ...alone.request.body, modelsNotAllowed: [] });
    await changed();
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
    await choose('decision', '');
    expect((q('checks-every-call') as HTMLInputElement).checked).toBe(false);
    expect(words(q('checks-before-help'))).toBe(
      'It looks only at calls that fail a static check, a few seconds each, and lets an ordinary one run.',
    );
  });

  it('says how to add a decision model when the key allows none', async () => {
    await open(NONE, { key: companyKey({ models: ['claude-haiku-4-5'] }) });
    expect(select('decision')!.disabled).toBe(true);
    expect(words(q('checks-decision-help'))).toBe(
      'It answers yes or no in a fraction of a second. The company key allows none yet. How to add one',
    );
  });

  it('refuses a model before a call that nothing would ever show a call', async () => {
    await open({ ...NONE, before: { rules: ['SECRET'], decisionModel: 'jev', everyCall: false } });
    await tick(rule('SECRET'));
    submitForm(el.querySelector('form'));
    await changed();
    expect(words(q('checks-error'))).toBe(
      'The model before a call would never be asked. Choose a static check, or let it check every call.',
    );
    await tick(q('checks-every-call') as HTMLInputElement);
    expect(q('checks-error')).toBeNull();
    const put = await save();
    put.flush({ ...put.request.body, modelsNotAllowed: [] });
    await changed();
    expect(notify.success).toHaveBeenCalledWith('Saved', 'Tool calls are checked before they run.');
  });

  it('says why nobody asks a model: the key no longer allows it', async () => {
    await open({ ...NONE, after: { model: 'gpt-5.4' }, modelsNotAllowed: ['gpt-5.4'] });
    expect(options('after')[1]).toEqual(['gpt-5.4', 'gpt-5.4 (not offered now)']);
    expect(words(q('checks-warning'))).toBe(
      'The company key no longer allows gpt-5.4, so nobody asks it. Choose another model, or widen the key’s models.',
    );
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
    await choose('decision', '');
    expect(q('checks-warning')).toBeNull();
  });

  it('offers no model without a gateway, and shows a refusal', async () => {
    await open(
      { ...NONE, after: { model: 'claude-haiku-4-5' }, modelsNotAllowed: ['claude-haiku-4-5'] },
      { key: companyKey({ gatewayConfigured: false, models: [] }), unconfigured: true },
    );
    expect(words(q('checks-model-note'))).toBe(
      'Set up the model gateway under Model access to choose a model.',
    );
    // The model chosen before can still be taken away, and the static checks work without one.
    expect(select('after')!.disabled).toBe(false);
    await choose('after', '');
    await tick(rule('NEW_TOOL'));
    const put = await save();
    expect(put.request.body).toEqual({
      before: { rules: ['NEW_TOOL'], decisionModel: null, model: null, everyCall: false },
      after: { model: null },
    });
    put.flush(problem(403, 'FORBIDDEN'), { status: 403, statusText: 'Forbidden' });
    await changed();
    expect(words(q('checks-error'))).toBe('Only owners and admins can change this.');
  });
});
