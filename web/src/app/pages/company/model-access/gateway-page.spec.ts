import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { ModelSettings } from '../../../api/generated/models';
import { aModelSettings, AT } from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  provideTestHttp,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { GatewayPage } from './gateway-page';
import { ModelSettingsStore } from './model-settings-store';

const SETTINGS = '/api/companies/c1/model-settings';
const MODELS = {
  models: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'gpt-5.4'],
  hosting: [],
  withoutPrice: [],
  withoutPriceAllowed: [],
  decisionModels: [],
};

describe('GatewayPage', () => {
  let fixture: ComponentFixture<GatewayPage>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let routes: Record<string, Answer>;

  async function open(settings: ModelSettings) {
    routes = {
      [`GET ${SETTINGS}`]: settings,
      [`GET ${SETTINGS}/models`]: settings.relayEnabled
        ? MODELS
        : new Refuse(409, 'GATEWAY_NOT_CONFIGURED'),
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        fakeNotify().provider,
        ModelSettingsStore,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(GatewayPage);
    el = fixture.nativeElement;
    await answer();
  }

  const answer = async (extra: Record<string, Answer> = {}): Promise<TestRequest[]> => {
    const sent = await serve(http, { ...routes, ...extra });
    await fixture.whenStable();
    return sent;
  };
  const by = (testId: string) => el.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const input = (id: string) => el.querySelector<HTMLInputElement>(`#${id}`)!;

  afterEach(() => http.verify());

  it.each<[string, Partial<ModelSettings>, string, string]>([
    [
      'never tested',
      { relayEnabled: false, testedAt: null },
      'UNTESTED',
      'Not tested Until a test passes, nothing is paid by a budget, and new conversations on a budget are refused. Test',
    ],
    [
      'changed since its test',
      { relayEnabled: false, testedAt: AT.earlier },
      'CHANGED',
      'Test it again The gateway or its admin key changed since its last test.',
    ],
    [
      'failed its test',
      { relayEnabled: false, testedAt: AT.earlier, lastError: 'connection refused' },
      'FAILED',
      'The last test failed connection refused. Nothing is paid by a budget until a test passes.',
    ],
    ['ready', { relayEnabled: true }, 'READY', 'Ready 3 models · tested'],
  ])('says where the gateway stands: %s', async (_, overrides, state, text) => {
    await open(aModelSettings(overrides));
    expect(by('gateway-status')!.getAttribute('data-state')).toBe(state);
    expect(words(by('gateway-status'))).toContain(text);
    expect(words(by('relay-url')!)).toContain(aModelSettings().relayBaseUrl);
  });

  it.each<[string, Answer, Partial<ModelSettings>, string]>([
    [
      'passes',
      { ok: true, models: MODELS.models },
      { testedAt: AT.start },
      'It answered and serves 3 models.',
    ],
    [
      'fails',
      new Refuse(502, 'GATEWAY_UNREACHABLE', { detail: 'LiteLLM did not answer' }),
      { relayEnabled: false, testedAt: AT.start, lastError: 'LiteLLM is down' },
      'Tinfirm could not reach the model gateway. LiteLLM did not answer. Nothing is paid by a budget until a test passes.',
    ],
  ])('tests the gateway, which %s', async (_, result, after, text) => {
    await open(aModelSettings());
    by('test-gateway')!.click();
    await answer({
      [`POST ${SETTINGS}/test`]: result,
      [`GET ${SETTINGS}`]: aModelSettings(after),
    });
    expect(words(by('test-result'))).toBe(text);
  });

  it('asks its own LiteLLM for its address and key once a save is tried, then saves and tests', async () => {
    await open(aModelSettings());
    expect(by('save-gateway')).toBeNull();
    input('gateway-EXTERNAL').click();
    await answer();
    // While it is being changed there is nothing to test.
    expect(by('gateway-status')).toBeNull();
    expect(words(el)).not.toContain('Enter the admin URL');
    submitForm(el.querySelector('#gateway-form'));
    await answer();
    expect(words(el)).toContain('Enter the admin URL of your LiteLLM.');
    expect(words(el)).toContain('Enter the master or admin key: it goes with the URL.');

    typeInto(input('gateway-url'), 'https://litellm.acme.test');
    typeInto(input('gateway-key'), 'sk-master');
    submitForm(el.querySelector('#gateway-form'));
    await answer({
      [`PUT ${SETTINGS}`]: new Refuse(400, 'INVALID_BASE_URL', {
        detail: 'The admin URL is not usable: a private address',
      }),
    });
    expect(words(by('save-error'))).toBe(
      'Tinfirm may not connect to this address. The admin URL is not usable: a private address.',
    );

    const saved = aModelSettings({
      gateway: 'EXTERNAL',
      adminUrl: 'https://litellm.acme.test',
      adminKeySet: true,
      relayEnabled: false,
      testedAt: null,
    });
    submitForm(el.querySelector('#gateway-form'));
    const sent = await answer({
      [`PUT ${SETTINGS}`]: saved,
      [`POST ${SETTINGS}/test`]: { ok: true, models: MODELS.models },
      [`GET ${SETTINGS}`]: { ...saved, relayEnabled: true, testedAt: AT.start },
      [`GET ${SETTINGS}/models`]: MODELS,
    });
    expect(sent.find((r) => r.request.method === 'PUT')!.request.body).toMatchObject({
      gateway: 'EXTERNAL',
      adminUrl: 'https://litellm.acme.test',
      adminKey: 'sk-master',
    });
    expect(by('gateway-status')!.getAttribute('data-state')).toBe('READY');
    expect(words(by('test-result'))).toBe('It answered and serves 3 models.');
  });

  it('takes keys from the company’s gateway, and discards what was picked', async () => {
    await open(aModelSettings());
    input('gateway-PROVIDED').click();
    await answer();
    typeInto(input('gateway-model-url'), 'https://ai-gateway.acme.test');
    el.querySelector<HTMLElement>('#gateway-member-keys')!.click();
    await answer();
    submitForm(el.querySelector('#gateway-form'));
    const sent = await answer({
      [`PUT ${SETTINGS}`]: new Refuse(403, 'FORBIDDEN'),
    });
    expect(sent[0].request.body).toMatchObject({
      gateway: 'PROVIDED',
      modelUrl: 'https://ai-gateway.acme.test',
      vendor: 'GENERIC',
      memberKeys: true,
    });
    expect(words(by('save-error'))).toBe('Only owners and admins set up the models.');
    by('discard-gateway')!.click();
    await answer();
    expect(input('gateway-BUNDLED').checked).toBe(true);
    expect(by('save-error')).toBeNull();
    expect(by('save-gateway')).toBeNull();
  });

  it('offers no LiteLLM of the deployment where it comes with none', async () => {
    await open(
      aModelSettings({
        configured: false,
        bundledAvailable: false,
        relayEnabled: false,
        testedAt: null,
      }),
    );
    expect(input('gateway-BUNDLED').disabled).toBe(true);
    expect(input('gateway-EXTERNAL').checked).toBe(true);
    expect(words(el)).toContain('This deployment comes with none');
  });
});
