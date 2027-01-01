import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { ModelHostingEntry, ModelSettings } from '../../../api/generated/models';
import { aModelSettings } from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  provideTestHttp,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { Models } from './models';

const SETTINGS = '/api/companies/c1/model-settings';
const PRICES = `${SETTINGS}/models-without-price`;

const entry = (model: string, overrides: Partial<ModelHostingEntry> = {}): ModelHostingEntry => ({
  model,
  served: true,
  effective: 'CLOUD',
  hosting: null,
  suggested: 'CLOUD',
  suggestedFrom: [],
  ...overrides,
});

describe('Models', () => {
  let fixture: ComponentFixture<Models>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  let routes: Record<string, Answer>;

  const list = (models: string[], withoutPrice: string[] = []) => ({
    models,
    hosting: [],
    withoutPrice,
    withoutPriceAllowed: [],
    decisionModels: [],
  });

  async function open(settings: ModelSettings, extra: Record<string, Answer> = {}) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    routes = {
      [`GET ${SETTINGS}`]: settings,
      [`GET ${SETTINGS}/models`]: list(['claude-sonnet', 'llama-3.3', 'qwen'], ['qwen']),
      [`GET ${SETTINGS}/hosting`]: {
        suggestions: 'READ',
        items: [
          entry('claude-sonnet'),
          entry('llama-3.3', { suggested: 'SELF_HOSTED' }),
          entry('ollama/*', {
            served: false,
            hosting: 'SELF_HOSTED',
            effective: 'SELF_HOSTED',
            suggested: null,
          }),
        ],
      },
      [`GET ${PRICES}`]: { items: [] },
      ...extra,
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        notifier.provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(Models);
    el = fixture.nativeElement;
    await answer();
  }

  const answer = async (extra: Record<string, Answer> = {}): Promise<TestRequest[]> => {
    const sent = await serve(http, { ...routes, ...extra });
    await fixture.whenStable();
    return sent;
  };
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
    document.querySelector<T>(selector)!;
  const row = (model: string) => $(`[data-model="${model}"]`);
  const openRow = async (model: string) => {
    row(model).querySelector('button')!.click();
    await answer();
  };
  const put = (sent: TestRequest[]) =>
    sent.filter((r) => r.request.method === 'PUT').map((r) => [r.request.url, r.request.body]);

  afterEach(() => {
    http.verify();
    $('.cdk-overlay-container')?.replaceChildren();
    fixture.destroy();
  });

  it('lists the models an admin must decide before those in use', async () => {
    await open(aModelSettings());
    const groups = Array.from(el.querySelectorAll('[data-testid=model-rows]')).map((group) => [
      words(group.querySelector('h2')),
      Array.from(group.querySelectorAll('[data-model]')).map((li) => li.getAttribute('data-model')),
    ]);
    expect(groups).toEqual([
      ['Need you 2', ['llama-3.3', 'qwen']],
      ['In use 2', ['claude-sonnet', 'ollama/*']],
    ]);
    expect(words(row('qwen').querySelector('[data-testid=model-words]'))).toBe(
      'No price, so agents can’t use it',
    );
    expect(words($('[data-testid=open-gateway]'))).toContain('Ready · 3 models');
  });

  it('confirms where a model runs, and reads the list again', async () => {
    await open(aModelSettings());
    await openRow('llama-3.3');
    expect(words($('[data-testid=hosting-detail]'))).toBe(
      'Nobody has said yet, so it counts as cloud. Your gateway suggests Self-hosted.',
    );
    $('#where-SELF_HOSTED').click();
    submitForm($('#model-form'));
    const sent = await answer({ [`PUT ${SETTINGS}/hosting`]: {} });
    expect(put(sent)).toEqual([
      [`${SETTINGS}/hosting`, { model: 'llama-3.3', hosting: 'SELF_HOSTED' }],
    ]);
    expect(sent.filter((r) => r.request.method === 'GET').map((r) => r.request.url)).toContain(
      `${SETTINGS}/hosting`,
    );
    expect(notify.success).toHaveBeenCalledWith('llama-3.3 saved');
  });

  it('takes a confirmed answer back, so that the model counts as cloud again', async () => {
    await open(aModelSettings());
    await openRow('ollama/*');
    // A prefix is allowed nothing without a price.
    expect($('[data-testid=model-price]')).toBeNull();
    $('#where-none').click();
    submitForm($('#model-form'));
    expect(put(await answer({ [`PUT ${SETTINGS}/hosting`]: {} }))).toEqual([
      [`${SETTINGS}/hosting`, { model: 'ollama/*', hosting: null }],
    ]);
  });

  it('allows a model without a price', async () => {
    await open(aModelSettings());
    await openRow('qwen');
    $('#without-price').click();
    await answer();
    submitForm($('#model-form'));
    expect(put(await answer({ [`PUT ${PRICES}`]: { items: [] } }))).toEqual([
      [PRICES, { model: 'qwen', allowed: true }],
    ]);
  });

  it('adds a prefix, and refuses a name the server would', async () => {
    await open(aModelSettings());
    $('[data-testid=add-model]').click();
    await answer();
    typeInto($('#model-name'), '*');
    submitForm($('#model-form'));
    await answer();
    expect(words($('[data-testid=model-panel]'))).toContain(
      'A prefix needs at least one character before the *.',
    );
    typeInto($('#model-name'), 'vllm/*');
    submitForm($('#model-form'));
    await answer();
    expect(words($('[data-testid=model-panel]'))).toContain('Say where it runs');
    $('#where-PRIVATE_CLOUD').click();
    submitForm($('#model-form'));
    expect(put(await answer({ [`PUT ${SETTINGS}/hosting`]: {} }))).toEqual([
      [`${SETTINGS}/hosting`, { model: 'vllm/*', hosting: 'PRIVATE_CLOUD' }],
    ]);
  });

  it('keeps the panel open when a save is refused, and says why', async () => {
    await open(aModelSettings());
    await openRow('llama-3.3');
    $('#where-CLOUD').click();
    submitForm($('#model-form'));
    await answer({ [`PUT ${SETTINGS}/hosting`]: new Refuse(403, 'FORBIDDEN') });
    expect(words($('[data-testid=model-error]'))).toBe('Only owners and admins set up the models.');
  });

  it('names twelve of many models that need an admin, then all of them', async () => {
    const many = Array.from({ length: 30 }, (_, i) => `openai/new-${String(i).padStart(2, '0')}`);
    await open(aModelSettings(), {
      [`GET ${SETTINGS}/models`]: list(many, many),
      [`GET ${SETTINGS}/hosting`]: { suggestions: 'NONE', items: [] },
    });
    expect(el.querySelectorAll('[data-model^=openai]')).toHaveLength(12);
    $('[data-testid=more-models]').click();
    await answer();
    expect(el.querySelectorAll('[data-model^=openai]')).toHaveLength(30);
  });

  it('says when the gateway’s deployments could not be read', async () => {
    await open(aModelSettings(), {
      [`GET ${SETTINGS}/hosting`]: {
        suggestions: 'FAILED',
        suggestionsError: 'HTTP 500',
        items: [],
      },
    });
    expect(words($('[data-testid=suggestions-failed]'))).toContain('HTTP 500');
  });

  it('is the choice of a gateway until one is set up: it saves, then tests', async () => {
    const before = aModelSettings({ configured: false, relayEnabled: false, testedAt: null });
    await open(before, {
      [`GET ${SETTINGS}/models`]: new Refuse(409, 'GATEWAY_NOT_CONFIGURED'),
    });
    expect(words($('[data-testid=gateway-setup]'))).toContain('No model gateway yet');
    expect($('[data-testid=add-model]')).toBeNull();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    submitForm($('[data-testid=gateway-setup]'));
    const sent = await answer({
      [`PUT ${SETTINGS}`]: aModelSettings({ relayEnabled: false, testedAt: null }),
      [`POST ${SETTINGS}/test`]: new Refuse(502, 'GATEWAY_UNREACHABLE'),
      [`GET ${SETTINGS}`]: aModelSettings({ relayEnabled: false, lastError: 'down' }),
    });
    expect(put(sent)).toEqual([
      [
        SETTINGS,
        { gateway: 'BUNDLED', defaultBudgetUsd: 50, budgetPeriod: '30d', defaultModels: [] },
      ],
    ]);
    // The gateway's page says what its test said.
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'models', 'gateway']);
  });
});
