import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { aTriggerSummary } from '../../../testing/fixtures';
import { Refuse, serve } from '../../../testing/serve';
import { fakeCurrentCompany, provideTestHttp, settle } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { type DraftHears, NO_HEARS } from './trigger-draft';
import { TriggerHearsField } from './trigger-hears-field';

const TRIGGERS = 'GET /api/companies/c1/triggers';

describe('TriggerHearsField', () => {
  let fixture: ComponentFixture<TriggerHearsField>;
  let http: HttpTestingController;
  let el: HTMLElement;

  const others = [
    aTriggerSummary({ id: 't-self', name: 'Itself' }),
    aTriggerSummary({ id: 't-review', name: 'Review changes', agentName: 'Reviewer' }),
    aTriggerSummary({ id: 't-weekly', name: 'Weekly', source: 'SCHEDULE', systemName: null }),
    ...[1, 2, 3, 4, 5].map((n) => aTriggerSummary({ id: `t-${n}`, name: `Other ${n}` })),
  ];

  async function open(draft: DraftHears = NO_HEARS, answer: unknown = { items: others }) {
    TestBed.configureTestingModule({
      imports: [TriggerHearsField],
      providers: [...provideTestHttp(), fakeCurrentCompany('MEMBER').provider],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(TriggerHearsField);
    fixture.componentRef.setInput('draft', draft);
    fixture.componentRef.setInput('triggerId', 't-self');
    el = fixture.nativeElement;
    await serve(http, { [TRIGGERS]: answer });
    el.querySelector<HTMLElement>('#trigger-hears-open')!.click();
    await settle();
  }

  const panel = () => document.querySelector<HTMLElement>('[data-testid=hears-panel]')!;

  afterEach(() => http.verify());

  const row = (id: string) => panel().querySelector<HTMLElement>(`[data-hears=${id}]`);
  const box = (id: string) => row(id)!.querySelector<HTMLInputElement>('input')!;

  async function tick(id: string): Promise<void> {
    box(id).click();
    await settle();
  }

  it('offers the other tracker triggers the reader sees, and asks after how many rounds', async () => {
    await open();
    expect(words(el.querySelector('#trigger-hears-open'))).toBe('Hears no other trigger');
    expect(row('t-self')).toBeNull();
    expect(row('t-weekly')).toBeNull();
    expect(words(row('t-review'))).toBe('Review changes Reviewer · Jira');
    expect(panel().querySelector('#trigger-max-rounds')).toBeNull();

    await tick('t-review');
    expect(fixture.componentInstance.draft()).toEqual({
      triggers: [{ id: 't-review', name: 'Review changes' }],
      maxRounds: 3,
    });
    const rounds = panel().querySelector<HTMLSelectElement>('#trigger-max-rounds')!;
    expect(rounds.value).toBe('3');
    rounds.value = '1';
    rounds.dispatchEvent(new Event('change'));
    await settle();
    expect(fixture.componentInstance.draft().maxRounds).toBe(1);
    // The form says it in one line once the panel is closed.
    expect(words(el.querySelector('#trigger-hears-open'))).toBe(
      'Hears “Review changes” Asks a person after 1 round',
    );

    await tick('t-review');
    expect(fixture.componentInstance.draft().triggers).toEqual([]);
  });

  it('takes five at most', async () => {
    await open({
      triggers: [1, 2, 3, 4, 5].map((n) => ({ id: `t-${n}`, name: null })),
      maxRounds: 3,
    });
    expect(box('t-review').disabled).toBe(true);
    expect(box('t-1').disabled).toBe(false);
    expect(words(panel())).toContain('At most 5 triggers.');
    await tick('t-1');
    expect(box('t-review').disabled).toBe(false);
  });

  it('keeps one it hears that the reader does not see until it is unticked', async () => {
    await open({ triggers: [{ id: 't-hidden', name: null }], maxRounds: 2 });
    expect(words(row('t-hidden'))).toBe('A trigger you do not see');
    expect(box('t-hidden').checked).toBe(true);
    await tick('t-hidden');
    expect(fixture.componentInstance.draft().triggers).toEqual([]);
  });

  it('says what a trigger that fires once per issue still hears', async () => {
    await open({ triggers: [{ id: 't-review', name: 'Review changes' }], maxRounds: 3 });
    expect(panel().querySelector('[data-testid=hears-once]')).toBeNull();
    fixture.componentRef.setInput('firesOnce', true);
    await settle();
    expect(words(panel().querySelector('[data-testid=hears-once]'))).toContain(
      'only on a change request that its own conversation opened',
    );
  });

  it('says when there is none, and when they cannot be read', async () => {
    await open(NO_HEARS, { items: [aTriggerSummary({ id: 't-self' })] });
    expect(words(panel().querySelector('[data-testid=no-hears]'))).toContain('no other trigger');
    TestBed.resetTestingModule();
    await open(NO_HEARS, new Refuse(500, 'INTERNAL'));
    expect(panel().querySelector('[role=alert]')).not.toBeNull();
  });
});
