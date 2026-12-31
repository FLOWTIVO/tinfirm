import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { AssistantSettings, ModelAccessView } from '../../../api/generated/models';
import { aModelAccess } from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { AssistantSettingsSection, assistantDetail, parseCap } from './assistant-settings';
import { SettingsData } from './settings-data';

const BASE = '/api/companies/c1';

const companyKey = (): ModelAccessView => ({
  ...aModelAccess({ models: ['claude-haiku-4-5'], modelsOverridden: true }),
  principalId: undefined,
});

function settings(overrides: Partial<AssistantSettings> = {}): AssistantSettings {
  return {
    enabled: true,
    dailyCapUsd: 2,
    spentTodayUsd: 0,
    state: 'READY',
    agentId: 'setup1',
    ...overrides,
  };
}

describe('AssistantSettingsSection', () => {
  let fixture: ComponentFixture<AssistantSettingsSection>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  async function open(assistant: AssistantSettings) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        notifier.provider,
        SettingsData,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AssistantSettingsSection);
    el = fixture.nativeElement;
    await settle();
    for (const req of http.match((r) => r.url === `${BASE}/secrets`)) req.flush({ items: [] });
    for (const req of http.match((r) => r.url === `${BASE}/memory-settings`)) {
      req.flush({ compactionModelAllowed: false });
    }
    // The other sections' states, which the settings' index reads.
    for (const req of http.match(`${BASE}/notifications/settings`)) req.flush(null);
    for (const req of http.match(`${BASE}/ai-apps/policy`)) req.flush(null);
    http.expectOne(`${BASE}/assistant`).flush(assistant);
    http.expectOne(`${BASE}/model-access/company-key`).flush(companyKey());
    http.expectOne(`${BASE}/model-settings/models`).flush({
      models: ['claude-haiku-4-5', 'gpt-5.4'],
      hosting: [],
      withoutPrice: [],
      withoutPriceAllowed: [],
      decisionModels: [],
    });
    await settle();
    await fixture.whenStable();
  }

  const save = () => el.querySelector('[data-testid=assistant-save]');

  afterEach(() => http.verify());

  it('shows the defaults, and saves a cap and a model', async () => {
    await open(settings());
    expect(words(el)).toContain('Each member pays for their own turns with it');
    expect(el.querySelector<HTMLInputElement>('#assistant-cap')!.value).toBe('2.00');
    expect(save()).toBeNull();

    typeInto(el.querySelector('#assistant-cap'), '5');
    const select = el.querySelector<HTMLSelectElement>('#assistant-model')!;
    select.value = 'claude-haiku-4-5';
    select.dispatchEvent(new Event('change'));
    await settle();
    await fixture.whenStable();
    expect(save()).not.toBeNull();

    submitForm(el.querySelector('#assistant-settings-form'));
    await settle();
    const put = http.expectOne({ method: 'PUT', url: `${BASE}/assistant` });
    expect(put.request.body).toEqual({ enabled: true, model: 'claude-haiku-4-5', dailyCapUsd: 5 });
    put.flush(settings({ dailyCapUsd: 5, model: 'claude-haiku-4-5' }));
    await settle();
    await fixture.whenStable();
    expect(notify.success).toHaveBeenCalledWith('Saved', 'On · 5.00 USD a day per member');
    expect(save()).toBeNull();
  });

  it('refuses a cap it cannot read, and shows the server’s refusal', async () => {
    await open(settings());
    typeInto(el.querySelector('#assistant-cap'), '12.345');
    await settle();
    await fixture.whenStable();
    expect(el.querySelector('[data-testid=assistant-cap-invalid]')).not.toBeNull();
    submitForm(el.querySelector('#assistant-settings-form'));
    await settle();
    http.expectNone({ method: 'PUT', url: `${BASE}/assistant` });

    typeInto(el.querySelector('#assistant-cap'), '3');
    await settle();
    submitForm(el.querySelector('#assistant-settings-form'));
    await settle();
    http
      .expectOne({ method: 'PUT', url: `${BASE}/assistant` })
      .flush(problem(400, 'MODEL_NOT_ALLOWED'), { status: 400, statusText: 'Bad Request' });
    await settle();
    await fixture.whenStable();
    expect(words(el.querySelector('[data-testid=assistant-error]')!)).toBe(
      'The company key does not allow this model. Widen its models first.',
    );
  });

  it('switches it off at once, with the saved cap and model', async () => {
    await open(settings({ model: 'claude-haiku-4-5' }));
    el.querySelector<HTMLElement>('#assistant-enabled')!.click();
    await settle();
    const put = http.expectOne({ method: 'PUT', url: `${BASE}/assistant` });
    expect(put.request.body).toEqual({
      enabled: false,
      model: 'claude-haiku-4-5',
      dailyCapUsd: 2,
    });
    put.flush(settings({ enabled: false, state: 'OFF', model: 'claude-haiku-4-5' }));
    await settle();
    await fixture.whenStable();
    expect(notify.success).toHaveBeenCalledWith('Setup assistant off', 'Off');
    expect(words(el.querySelector('[data-testid=assistant-enabled-state]')!)).toBe('Off');
    expect(save()).toBeNull();
  });

  it('says what each state means', () => {
    expect(assistantDetail(settings({ enabled: false }))).toBe('Off');
    expect(assistantDetail(settings({ dailyCapUsd: 0 }))).toBe('Cap of 0: offered to nobody');
    expect(assistantDetail(settings())).toBe('On · 2.00 USD a day per member');
    expect(parseCap('2,5')).toBe(2.5);
    expect(parseCap('1001')).toBeNull();
    expect(parseCap('-1')).toBeNull();
    expect(parseCap('0')).toBe(0);
  });
});
