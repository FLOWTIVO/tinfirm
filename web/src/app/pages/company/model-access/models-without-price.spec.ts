import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { AllowedModelWithoutPrice } from '../../../api/generated/models';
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
import { ModelsWithoutPrice, wholeModelNameError, withoutPriceRows } from './models-without-price';

const URL = '/api/companies/c1/model-settings/models-without-price';

const allowed = (model: string, by: string | null = 'Jana'): AllowedModelWithoutPrice => ({
  model,
  allowedAt: '2026-10-01T09:00:00Z',
  allowedByName: by,
});

describe('withoutPriceRows', () => {
  it('lists every model without a price and every allowed one, and what the gateway says of it', () => {
    const rows = withoutPriceRows(
      ['a-priced', 'b-free', 'c-free'],
      ['c-free', 'b-free'],
      [allowed('c-free'), allowed('a-priced'), allowed('openrouter/new')],
    );
    expect(rows.map((row) => [row.model, row.allowed !== null, row.now])).toEqual([
      ['a-priced', true, 'PRICED'],
      ['b-free', false, 'NO_PRICE'],
      ['c-free', true, 'NO_PRICE'],
      ['openrouter/new', true, 'NOT_LISTED'],
    ]);
  });
});

describe('wholeModelNameError', () => {
  it.each`
    name               | error
    ${'ollama/qwen3'}  | ${null}
    ${' '}             | ${'Type the model’s name.'}
    ${'two words'}     | ${'A model name has no spaces.'}
    ${'ollama/*'}      | ${'Type one model’s whole name, without a *.'}
    ${'x'.repeat(201)} | ${'At most 200 characters.'}
  `('$name: $error', ({ name, error }) => {
    expect(wholeModelNameError(name)).toBe(error);
  });
});

describe('ModelsWithoutPrice', () => {
  let fixture: ComponentFixture<ModelsWithoutPrice>;
  let http: HttpTestingController;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  let changes: number;

  const el = () => fixture.nativeElement as HTMLElement;
  const q = (id: string) => el().querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const row = (model: string) => el().querySelector<HTMLElement>(`[data-model="${model}"]`)!;
  const toggle = (model: string) => row(model).querySelector<HTMLButtonElement>('button')!;
  const state = (model: string) =>
    words(row(model).querySelector('[data-testid="without-price-state"]'));

  async function render() {
    await settle();
    fixture.detectChanges();
  }

  async function create(
    withoutPrice: string[],
    items: AllowedModelWithoutPrice[],
    note: string | null = null,
  ) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      providers: [...provideTestHttp(), fakeCurrentCompany('ADMIN').provider, notifier.provider],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ModelsWithoutPrice);
    fixture.componentRef.setInput('served', ['claude-sonnet', ...withoutPrice]);
    fixture.componentRef.setInput('withoutPrice', withoutPrice);
    fixture.componentRef.setInput('note', note);
    changes = 0;
    fixture.componentInstance.changed.subscribe(() => changes++);
    fixture.detectChanges();
    await settle();
    http.expectOne(URL).flush({ items });
    await render();
  }

  afterEach(() => http.verify());

  it('says of each model whether it is refused, or who allowed it and what limits it', async () => {
    await create(
      ['llama', 'qwen'],
      [allowed('qwen'), allowed('claude-sonnet', null), allowed('openrouter/new')],
    );
    expect(state('llama')).toBe('Refused on every budget.');
    expect(toggle('llama').getAttribute('aria-checked')).toBe('false');
    expect(state('qwen')).toMatch(
      /^No budget limits what agents spend on it\. Allowed by Jana .+\.$/,
    );
    expect(toggle('qwen').getAttribute('aria-checked')).toBe('true');
    expect(toggle('qwen').getAttribute('aria-label')).toBe('Allow qwen');
    // It got a price since; and one that only a wildcard of the gateway serves.
    expect(state('claude-sonnet')).toMatch(
      /^It has a price now, so budgets limit it\. Allowed (?!by).+\.$/,
    );
    expect(state('openrouter/new')).toContain('The gateway does not list it.');
  });

  it('allows a model with its switch, and refuses it again', async () => {
    await create(['llama'], []);
    toggle('llama').click();
    await render();
    const put = http.expectOne({ method: 'PUT', url: URL });
    expect(put.request.body).toEqual({ model: 'llama', allowed: true });
    put.flush({ items: [allowed('llama')] });
    await render();
    expect(notify.success).toHaveBeenCalledWith('llama is allowed without a price');
    expect(state('llama')).toContain('No budget limits what agents spend on it.');
    expect(changes).toBe(1);

    toggle('llama').click();
    await render();
    const off = http.expectOne({ method: 'PUT', url: URL });
    expect(off.request.body).toEqual({ model: 'llama', allowed: false });
    off.flush({ items: [] });
    await render();
    expect(state('llama')).toBe('Refused on every budget.');
    expect(changes).toBe(2);
  });

  it('allows a model by its typed name, which must be a whole one', async () => {
    await create([], []);
    expect(words(q('without-price-none'))).toBe('Every model the gateway lists has a price.');
    const input = () => el().querySelector<HTMLInputElement>('#without-price-new')!;
    typeInto(input(), 'openrouter/*');
    submitForm(q('without-price-add'));
    await render();
    expect(words(el().querySelector('#without-price-new-error'))).toBe(
      'Type one model’s whole name, without a *.',
    );
    typeInto(input(), ' openrouter/new ');
    submitForm(q('without-price-add'));
    // Enter again before the answer: one request.
    submitForm(q('without-price-add'));
    await render();
    const put = http.expectOne({ method: 'PUT', url: URL });
    expect(put.request.body).toEqual({ model: 'openrouter/new', allowed: true });
    put.flush({ items: [allowed('openrouter/new')] });
    await render();
    expect(state('openrouter/new')).toContain('The gateway does not list it.');
    expect(input().value).toBe('');
  });

  it('puts the switch back when the save fails, and says why', async () => {
    await create(['llama'], []);
    toggle('llama').click();
    await render();
    http
      .expectOne({ method: 'PUT', url: URL })
      .flush(problem(400, 'VALIDATION_FAILED'), { status: 400, statusText: 'Bad Request' });
    await render();
    http.expectOne({ method: 'GET', url: URL }).flush({ items: [] });
    await render();
    expect(notify.error).toHaveBeenCalledWith('Couldn’t allow llama', expect.anything());
    expect(toggle('llama').getAttribute('aria-checked')).toBe('false');
    expect(changes).toBe(0);
  });

  it('names twelve of many refused models and every allowed one, then all of them', async () => {
    const many = Array.from({ length: 30 }, (_, i) => `openai/new-${String(i).padStart(2, '0')}`);
    await create(many, [allowed('openai/new-29')]);
    expect(el().querySelectorAll('li')).toHaveLength(13);
    expect(words(q('without-price-more'))).toBe('Show 17 more');
    q('without-price-more')!.click();
    await render();
    expect(el().querySelectorAll('li')).toHaveLength(30);
    expect(q('without-price-more')).toBeNull();
  });

  it('says why the gateway lists no model', async () => {
    await create([], [], 'The gateway lists its models once it passes its test.');
    expect(words(q('without-price-none'))).toBe(
      'The gateway lists its models once it passes its test.',
    );
  });
});
