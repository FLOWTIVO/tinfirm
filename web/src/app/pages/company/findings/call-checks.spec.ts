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

const companyKey = (overrides: Partial<ModelAccessView> = {}): ModelAccessView => ({
  ...aModelAccess({ models: ['claude-haiku-4-5'], modelsOverridden: true, ...overrides }),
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
        models: ['claude-haiku-4-5', 'gpt-5.4'],
        hosting: [],
        withoutPrice: [],
        withoutPriceAllowed: [],
      });
    }
    await settle();
    await fixture.whenStable();
  }

  const q = (id: string) => el.querySelector<HTMLElement>(`[data-testid=${id}]`);
  const select = () => el.querySelector<HTMLSelectElement>('#check-model')!;
  const choose = async (value: string) => {
    select().value = value;
    select().dispatchEvent(new Event('change'));
    await settle();
    await fixture.whenStable();
  };
  const save = async () => {
    submitForm(el.querySelector('form'));
    await settle();
    return http.expectOne({ method: 'PUT', url: SETTINGS });
  };

  afterEach(() => http.verify());

  it('chooses a model the company key allows, and takes it away again', async () => {
    await open({ checkModelAllowed: false });
    expect(Array.from(select().options).map((o) => [o.value, words(o)])).toEqual([
      ['', 'None: no call is checked'],
      ['claude-haiku-4-5', 'claude-haiku-4-5'],
    ]);
    expect(q('save-check-model')).toBeNull();
    expect(q('check-warning')).toBeNull();

    await choose('claude-haiku-4-5');
    let put = await save();
    expect(put.request.body).toEqual({ checkModel: 'claude-haiku-4-5' });
    // A second press while it saves asks nothing.
    submitForm(el.querySelector('form'));
    put.flush({ checkModel: 'claude-haiku-4-5', checkModelAllowed: true });
    await settle();
    await fixture.whenStable();
    expect(notify.success).toHaveBeenCalledWith(
      'Saved',
      'claude-haiku-4-5 checks unusual calls before they run.',
    );
    expect(q('save-check-model')).toBeNull();

    await choose('');
    put = await save();
    expect(put.request.body).toEqual({ checkModel: null });
    put.flush({ checkModelAllowed: false });
    await settle();
    expect(notify.success).toHaveBeenLastCalledWith('Saved', 'No call is checked before it runs.');
  });

  it('says why calls run unchecked: the key no longer allows the model', async () => {
    await open({ checkModel: 'gpt-5.4', checkModelAllowed: false });
    expect(words(q('check-warning'))).toBe(
      'The company key no longer allows gpt-5.4: calls run unchecked until you choose another model or widen the key’s models.',
    );
  });

  it('says why the latest check gave no answer', async () => {
    await open({
      checkModel: 'claude-haiku-4-5',
      checkModelAllowed: true,
      lastFailure: {
        at: '2026-12-31T05:00:00Z',
        code: 'BUDGET_SPENT',
        detail: 'The company’s own key’s budget is spent',
      },
    });
    expect(words(q('check-warning'))).toMatch(
      /^The latest check, .+, gave no answer, and its call ran unchecked\. The company’s own key’s budget is spent$/,
    );
    await choose('');
    expect(q('check-warning')).toBeNull();
  });

  it('offers no model without a gateway, and shows a refusal', async () => {
    await open(
      { checkModel: 'claude-haiku-4-5', checkModelAllowed: false },
      { key: companyKey({ gatewayConfigured: false, models: [] }), unconfigured: true },
    );
    expect(words(q('check-model-note'))).toBe('Set up the model gateway under Model access first.');
    // The model chosen before can still be taken away.
    expect(select().disabled).toBe(false);
    await choose('');
    const put = await save();
    put.flush(problem(403, 'FORBIDDEN'), { status: 403, statusText: 'Forbidden' });
    await settle();
    await fixture.whenStable();
    expect(words(q('check-error'))).toBe('Only owners and admins can choose the model.');
  });
});
