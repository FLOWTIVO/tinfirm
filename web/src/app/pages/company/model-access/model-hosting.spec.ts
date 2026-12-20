import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { ModelHostingList } from '../../../api/generated/models';
import {
  fakeCurrentCompany,
  fakeNotify,
  provideTestHttp,
  settle,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { hostingNameError, ModelHostingView } from './model-hosting';

const HOSTING = '/api/companies/c1/model-settings/hosting';

const LIST: ModelHostingList = {
  suggestions: 'READ',
  items: [
    {
      model: 'claude-sonnet-4-5',
      served: true,
      effective: 'CLOUD',
      hosting: null,
      suggested: 'CLOUD',
      suggestedFrom: ['anthropic: Cloud'],
    },
    {
      model: 'llama-3.3',
      served: true,
      effective: 'CLOUD',
      hosting: null,
      suggested: 'SELF_HOSTED',
      suggestedFrom: ['hosted_vllm at 10.0.4.2: Self-hosted'],
    },
    {
      model: 'ollama/qwen',
      served: true,
      effective: 'SELF_HOSTED',
      hosting: null,
      matchedBy: 'ollama/*',
      suggestedFrom: [],
    },
    {
      model: 'ollama/*',
      served: false,
      effective: 'SELF_HOSTED',
      hosting: 'SELF_HOSTED',
      suggestedFrom: [],
    },
  ],
};

describe('hostingNameError', () => {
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
    expect(hostingNameError(name)).toBe(error);
  });
});

describe('ModelHostingView', () => {
  let fixture: ComponentFixture<ModelHostingView>;
  let http: HttpTestingController;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  const el = () => fixture.nativeElement as HTMLElement;
  const row = (model: string) => el().querySelector<HTMLElement>(`[data-model="${model}"]`)!;

  async function create(list: ModelHostingList = LIST) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      providers: [...provideTestHttp(), fakeCurrentCompany('ADMIN').provider, notifier.provider],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ModelHostingView);
    fixture.detectChanges();
    await settle();
    http.expectOne(HOSTING).flush(list);
    await settle();
    fixture.detectChanges();
  }

  afterEach(() => http.verify());

  it('lists each model with what counts now and what Tinfirm suggests', async () => {
    await create();
    expect(words(row('llama-3.3').querySelector('[data-testid=hosting-detail]'))).toBe(
      'Counts as Cloud · suggested Self-hosted (hosted_vllm at 10.0.4.2: Self-hosted)',
    );
    expect(words(row('ollama/qwen').querySelector('[data-testid=hosting-detail]'))).toBe(
      'Self-hosted through ollama/*',
    );
    expect(words(row('ollama/*').querySelector('[data-testid=hosting-detail]'))).toBe(
      'Confirmed Self-hosted',
    );
    expect(row('ollama/*').querySelector<HTMLSelectElement>('select')!.value).toBe('SELF_HOSTED');
    expect(row('llama-3.3').querySelector<HTMLSelectElement>('select')!.value).toBe('');
  });

  it('confirms a suggestion only when the admin picks it, and reads the list again', async () => {
    await create();
    const select = row('llama-3.3').querySelector<HTMLSelectElement>('select')!;
    select.value = 'SELF_HOSTED';
    select.dispatchEvent(new Event('change'));
    await settle();
    const req = http.expectOne({ method: 'PUT', url: HOSTING });
    expect(req.request.body).toEqual({ model: 'llama-3.3', hosting: 'SELF_HOSTED' });
    req.flush({ model: 'llama-3.3', hosting: 'SELF_HOSTED', confirmed: true });
    await settle();
    expect(notify.success).toHaveBeenCalledWith('llama-3.3 confirmed as Self-hosted');
    http.expectOne(HOSTING).flush(LIST);
    await settle();
  });

  it('forgets a confirmation, so the model counts as Cloud again', async () => {
    await create();
    const select = row('ollama/*').querySelector<HTMLSelectElement>('select')!;
    select.value = '';
    select.dispatchEvent(new Event('change'));
    await settle();
    const req = http.expectOne({ method: 'PUT', url: HOSTING });
    expect(req.request.body).toEqual({ model: 'ollama/*', hosting: null });
    req.flush({ model: 'ollama/*', hosting: 'CLOUD', confirmed: false });
    await settle();
    expect(notify.success).toHaveBeenCalledWith('ollama/* counts as Cloud again');
    http.expectOne(HOSTING).flush(LIST);
    await settle();
  });

  it('confirms a prefix typed by the admin, and refuses one the server would', async () => {
    await create();
    const form = el().querySelector<HTMLFormElement>('[data-testid=hosting-add]')!;
    typeInto(el().querySelector('#hosting-new'), '*');
    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    expect(words(el().querySelector('#hosting-new-error'))).toBe(
      'A prefix needs at least one character before the *.',
    );
    http.expectNone({ method: 'PUT', url: HOSTING });

    typeInto(el().querySelector('#hosting-new'), 'vllm/*');
    form.dispatchEvent(new Event('submit'));
    await settle();
    const req = http.expectOne({ method: 'PUT', url: HOSTING });
    expect(req.request.body).toEqual({ model: 'vllm/*', hosting: 'SELF_HOSTED' });
    req.flush({ model: 'vllm/*', hosting: 'SELF_HOSTED', confirmed: true });
    await settle();
    http.expectOne(HOSTING).flush(LIST);
    await settle();
    fixture.detectChanges();
    expect(el().querySelector<HTMLInputElement>('#hosting-new')!.value).toBe('');
  });

  it('says when the gateway’s deployments could not be read', async () => {
    await create({ suggestions: 'FAILED', suggestionsError: 'HTTP 500', items: [] });
    expect(words(el().querySelector('[data-testid=suggestions-failed]'))).toContain('HTTP 500');
  });
});
