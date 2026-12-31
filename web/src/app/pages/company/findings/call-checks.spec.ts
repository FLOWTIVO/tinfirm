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

/** A company that never chose anything: off, with what an admin finds chosen when they turn it on. */
const OFF: RunReviewSettings = {
  checked: 'OFF',
  rules: ['NEW_TOOL', 'SECRET', 'HIDDEN_TEXT'],
  checkReads: true,
  holdUnanswered: true,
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

  it('is off at first, and turns on with every rule and the models chosen', async () => {
    await open(OFF);
    expect(options('when')).toEqual([
      ['OFF', 'Off'],
      ['BEFORE_CALL', 'Before the call runs'],
      ['AFTER_CALL', 'Without waiting'],
    ]);
    expect(select('every')).toBeNull();
    expect(q('save-checks')).toBeNull();

    await choose('when', 'BEFORE_CALL');
    expect(options('every')).toEqual([
      ['', 'None: only the rules look'],
      ['jev', 'jev (decision model)'],
      ['claude-haiku-4-5', 'claude-haiku-4-5'],
    ]);
    expect(options('flagged')).toEqual([
      ['', 'None'],
      ['claude-haiku-4-5', 'claude-haiku-4-5'],
      ['jev', 'jev (decision model)'],
    ]);
    expect(q('checks-reads')).toBeNull();
    await choose('every', 'jev');
    expect(q('checks-slow')).toBeNull();
    expect(options('flagged')[0]).toEqual(['', 'None: the model above decides']);
    await tick(q('checks-reads') as HTMLInputElement);
    await choose('flagged', 'claude-haiku-4-5');
    await choose('unanswered', 'RUN');
    await tick(rule('HIDDEN_TEXT'));

    const put = await save();
    expect(put.request.body).toEqual({
      checked: 'BEFORE_CALL',
      rules: ['NEW_TOOL', 'SECRET'],
      everyCallModel: 'jev',
      checkReads: false,
      flaggedCallModel: 'claude-haiku-4-5',
      holdUnanswered: false,
    });
    // A second press while it saves asks nothing.
    submitForm(el.querySelector('form'));
    put.flush({ ...put.request.body, modelsNotAllowed: [] });
    await changed();
    expect(notify.success).toHaveBeenCalledWith('Saved', 'Tool calls are checked before they run.');
    expect(q('save-checks')).toBeNull();
  });

  it('warns that every call waits for a model that is no decision model, unless none waits', async () => {
    await open({ ...OFF, checked: 'BEFORE_CALL', everyCallModel: 'claude-haiku-4-5' });
    expect(words(q('checks-slow'))).toBe(
      'claude-haiku-4-5 is no decision model: every call waits for it, a few seconds each time.',
    );
    await choose('when', 'AFTER_CALL');
    expect(q('checks-slow')).toBeNull();
    // Nothing is held then, so there is nothing to say about a call nobody judged.
    expect(select('unanswered')).toBeNull();
  });

  it('asks for a rule or a model that looks at every call', async () => {
    await open({ ...OFF, checked: 'BEFORE_CALL', rules: ['SECRET'] });
    await tick(rule('SECRET'));
    submitForm(el.querySelector('form'));
    await changed();
    expect(words(q('checks-error'))).toBe(
      'Choose a rule, or a model that looks at every call. Or turn the checks off.',
    );
    await tick(rule('SECRET'));
    expect(q('checks-error')).toBeNull();
    expect(q('save-checks')).toBeNull();
  });

  it('says why nobody asks a model: the key no longer allows it', async () => {
    await open({
      ...OFF,
      checked: 'AFTER_CALL',
      flaggedCallModel: 'gpt-5.4',
      modelsNotAllowed: ['gpt-5.4'],
    });
    expect(options('flagged')[1]).toEqual(['gpt-5.4', 'gpt-5.4 (not offered now)']);
    expect(words(q('checks-warning'))).toBe(
      'The company key no longer allows gpt-5.4, so nobody asks it. Choose another model, or widen the key’s models.',
    );
  });

  it('says why a model gave no answer', async () => {
    await open({
      ...OFF,
      checked: 'BEFORE_CALL',
      everyCallModel: 'jev',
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
    await choose('every', '');
    expect(q('checks-warning')).toBeNull();
  });

  it('offers no model without a gateway, and shows a refusal', async () => {
    await open(
      {
        ...OFF,
        checked: 'BEFORE_CALL',
        flaggedCallModel: 'claude-haiku-4-5',
        modelsNotAllowed: ['claude-haiku-4-5'],
      },
      { key: companyKey({ gatewayConfigured: false, models: [] }), unconfigured: true },
    );
    expect(words(q('checks-model-note'))).toBe(
      'Set up the model gateway under Model access to choose a model.',
    );
    // The model chosen before can still be taken away, and the rules work without one.
    expect(select('flagged')!.disabled).toBe(false);
    await choose('flagged', '');
    const put = await save();
    expect(put.request.body.flaggedCallModel).toBeNull();
    put.flush(problem(403, 'FORBIDDEN'), { status: 403, statusText: 'Forbidden' });
    await changed();
    expect(words(q('checks-error'))).toBe('Only owners and admins can change this.');
  });
});
