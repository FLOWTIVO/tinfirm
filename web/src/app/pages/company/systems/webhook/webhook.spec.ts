import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { Type } from '@angular/core';
import type { ExternalSystem } from '../../../../api/generated/models';
import {
  aFeedSystem,
  aWebhookDelivery,
  aWebhookMapped,
  aWebhookSystem,
  IDS,
} from '../../../../testing/fixtures';
import {
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../../../testing/test-helpers';
import { words } from '../../../../testing/words';
import {
  type DeliveriesSummary,
  deliveryName,
  deliveryStatus,
  WebhookDeliveries,
  weekLine,
} from './webhook-deliveries';
import { isPointer, mappingBody, WebhookMapping } from './webhook-mapping';
import { senderInstructions } from './webhook-secret';
import { FeedSetup } from './feed-setup';
import { secretDue, WebhookSetup } from './webhook-setup';

const API = `/api/companies/c1/systems/${IDS.hook}`;
const SIGNED = aWebhookSystem({
  webhook: {
    ...aWebhookSystem().webhook!,
    scheme: 'STANDARD',
    secretHeader: null,
    maxPerMinute: null,
    perMinute: 60,
  },
});

/** A sender that signs its own way, as Linear does (ADR-0136). */
const LINEAR = aWebhookSystem({
  webhook: {
    ...SIGNED.webhook!,
    scheme: 'BODY_SIGNATURE',
    signature: {
      header: 'Linear-Signature',
      encoding: 'HEX',
      deliveryIdHeader: 'Linear-Delivery',
      timestamp: '/webhookTimestamp',
    },
  },
});

describe('the webhook’s words', () => {
  it.each`
    week                                          | feed     | line
    ${{ deliveries: 0, failed: 0, refused: 0 }}   | ${false} | ${'None in 7 days'}
    ${{ deliveries: 1, failed: 0, refused: 0 }}   | ${false} | ${'1 in 7 days'}
    ${{ deliveries: 312, failed: 2, refused: 0 }} | ${false} | ${'312 in 7 days, 2 not mapped'}
    ${{ deliveries: 0, failed: 0, refused: 9 }}   | ${false} | ${'None in 7 days, 9 refused'}
    ${{ deliveries: 12, failed: 0, refused: 0 }}  | ${true}  | ${'12 new in 7 days'}
  `('says the last 7 days as "$line"', ({ week, feed, line }) => {
    expect(weekLine({ since: '2026-10-08T08:00:00Z', ...week }, feed)).toBe(line);
  });

  it.each`
    pointer            | valid
    ${''}              | ${true}
    ${'/issue/key'}    | ${true}
    ${'/a~1b/c~0d'}    | ${true}
    ${'/items/0/name'} | ${true}
    ${'issue/key'}     | ${false}
    ${'/bad~2escape'}  | ${false}
    ${'$.issue.key'}   | ${false}
  `('"$pointer" is a JSON Pointer: $valid', ({ pointer, valid }) => {
    expect(isPointer(pointer)).toBe(valid);
  });

  it('sends the whole mapping, a blank field as none', () => {
    expect(
      mappingBody({
        event: ' /action ',
        subjectKey: '/issue/key',
        subjectTitle: '',
        subjectUrl: '',
        actorId: '',
        actorName: '',
        text: '',
        deliveryId: '',
      }),
    ).toEqual({
      event: '/action',
      subjectKey: '/issue/key',
      subjectTitle: null,
      subjectUrl: null,
      actorId: null,
      actorName: null,
      text: null,
      deliveryId: null,
    });
  });

  it.each`
    status              | firings | failure                        | label                                      | tone
    ${'FIRED'}          | ${1}    | ${null}                        | ${'Fired 1 trigger'}                       | ${'good'}
    ${'FIRED'}          | ${2}    | ${null}                        | ${'Fired 2 triggers'}                      | ${'good'}
    ${'NO_TRIGGER'}     | ${0}    | ${null}                        | ${'Fired nothing'}                         | ${'muted'}
    ${'MAPPING_FAILED'} | ${0}    | ${null}                        | ${'Not mapped'}                            | ${'fail'}
    ${'MAPPING_FAILED'} | ${0}    | ${'subjectKey reads an array'} | ${'Not mapped: subjectKey reads an array'} | ${'fail'}
  `('a $status delivery reads "$label"', ({ status, firings, failure, label, tone }) => {
    expect(deliveryStatus({ status, firings, failure })).toMatchObject({ label, tone });
  });

  it.each`
    case                        | delivery                                                    | feed     | name
    ${'its event and subject'}  | ${{}}                                                       | ${false} | ${'opened OPS-7'}
    ${'that it has no event'}   | ${{ event: null, subjectKey: null }}                        | ${false} | ${'No event'}
    ${'a feed item’s title'}    | ${{ body: { title: 'CVE-2026-1' } }}                        | ${true}  | ${'CVE-2026-1'}
    ${'its key, the body gone'} | ${{ body: null, subjectKey: 'https://cve.example.test/1' }} | ${true}  | ${'https://cve.example.test/1'}
  `('names a delivery by $case', ({ delivery, feed, name }) => {
    expect(deliveryName(aWebhookDelivery(delivery), feed)).toBe(name);
  });

  it.each`
    scheme             | header           | says
    ${'STANDARD'}      | ${null}          | ${'webhook-signature'}
    ${'SECRET_HEADER'} | ${null}          | ${'the X-Tinfirm-Secret header'}
    ${'SECRET_HEADER'} | ${'X-Ops-Token'} | ${'the X-Ops-Token header'}
  `('tells the sender how to prove a $scheme delivery', ({ scheme, header, says }) => {
    expect(senderInstructions({ scheme, secretHeader: header })).toContain(says);
  });

  it('says how a sender’s own signature is written, and where', () => {
    expect(senderInstructions(LINEAR.webhook!)).toContain(
      'the signature, in hexadecimal, in the Linear-Signature header',
    );
    expect(
      senderInstructions({
        scheme: 'BODY_SIGNATURE',
        signature: { header: 'X-Signature', encoding: 'BASE64', prefix: 'v1=' },
      }),
    ).toContain('the signature, in base64 after v1=, in the X-Signature header');
  });

  it.each`
    age   | due
    ${10} | ${false}
    ${91} | ${true}
  `('a secret $age days old is due for a rotation: $due', ({ age, due }) => {
    const now = new Date('2026-10-12T00:00:00Z');
    const set = new Date(now.getTime() - age * 86_400_000).toISOString();
    expect(secretDue(set, now)).toBe(due);
    expect(secretDue(null, now)).toBe(false);
  });
});

describe('the webhook’s parts', () => {
  let http: HttpTestingController;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  const overlay = () => document.querySelector('.cdk-overlay-container');
  const over = <T extends HTMLElement>(testId: string) =>
    document.querySelector<T>(`.cdk-overlay-container [data-testid=${testId}]`);

  async function create<T>(type: Type<T>, system: ExternalSystem, canManage = true) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({ providers: [...provideTestHttp(), notifier.provider] });
    http = TestBed.inject(HttpTestingController);
    const fixture: ComponentFixture<T> = TestBed.createComponent(type);
    fixture.componentRef.setInput('companyId', 'c1');
    fixture.componentRef.setInput('system', system);
    if ('canManage' in (fixture.componentInstance as object)) {
      fixture.componentRef.setInput('canManage', canManage);
    }
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    return {
      fixture,
      el,
      by: (id: string) => el.querySelector<HTMLElement>(`[data-testid=${id}]`),
    };
  }

  async function click(target: HTMLElement | null | undefined): Promise<void> {
    target!.click();
    await settle();
  }

  /** Opens a line of the Setup. */
  const openRow = (row: HTMLElement | null) => click(row?.querySelector('button'));

  async function choose(id: string, value: string): Promise<void> {
    const select = document.querySelector<HTMLSelectElement>(`select#${id}`)!;
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await settle();
  }

  afterEach(() => {
    http.verify();
    overlay()?.replaceChildren();
  });

  describe('WebhookSetup', () => {
    it.each`
      case                   | system              | weaker   | proof                                                                                    | rate
      ${'a secret header'}   | ${aWebhookSystem()} | ${true}  | ${'Secret in the X-Ops-Token header. The weaker way: whoever captures one delivery can'} | ${'120 at most'}
      ${'signed deliveries'} | ${SIGNED}           | ${false} | ${'Signed (Standard Webhooks)'}                                                          | ${'60, as the company'}
    `('shows the URL and $case', async ({ system, weaker, proof, rate }) => {
      const { by } = await create(WebhookSetup, system);
      expect(words(by('webhook-url'))).toBe(`https://tinfirm.acme.test/api/hooks/${IDS.hook}`);
      expect(words(by('webhook-scheme-shown'))).toContain(`Proof ${proof}`);
      expect(!!by('webhook-scheme-shown')?.querySelector('.text-warning')).toBe(weaker);
      expect(words(by('webhook-rate'))).toBe(`Deliveries a minute ${rate}`);
    });

    it('shows where a sender’s own signature, its id and its time are', async () => {
      const { by } = await create(WebhookSetup, LINEAR);
      const proof = words(by('webhook-scheme-shown'));
      expect(proof).toContain('Signed body, in the Linear-Signature header.');
      expect(proof).toContain('Delivery ID in the Linear-Delivery header.');
      expect(proof).toContain('Sent at /webhookTimestamp: refused more than 5 minutes from now.');
    });

    it('says what a sender without a time in its body leaves open', async () => {
      const { by } = await create(
        WebhookSetup,
        aWebhookSystem({
          webhook: { ...LINEAR.webhook!, signature: { header: 'X-Signature', encoding: 'HEX' } },
        }),
      );
      const proof = words(by('webhook-scheme-shown'));
      expect(proof).toContain('No header with a delivery ID');
      expect(proof).toContain('a delivery of more than 7 days ago can be sent again');
    });

    it('takes the secret the sender made, and shows it nowhere', async () => {
      const { by } = await create(WebhookSetup, LINEAR);
      const secret = 'lin_wh_test-value-0001'; // gitleaks:allow (test fixture)
      await openRow(by('rotate-secret'));
      await click(over('own-secret'));
      const confirm = over<HTMLButtonElement>('confirm-rotate-secret')!;
      const value = () => over<HTMLInputElement>('own-secret-value')!;
      expect(value().type).toBe('password');
      typeInto(value(), 'too short');
      await settle();
      expect(confirm.disabled).toBe(true);
      typeInto(value(), ` ${secret} `);
      await settle();
      expect(confirm.disabled).toBe(false);
      await click(confirm);
      const req = http.expectOne({ method: 'POST', url: `${API}/webhook/rotate` });
      expect(req.request.body).toEqual({ secret });
      req.flush({ secret: null, previousUntil: '2026-10-13T08:00:00Z' });
      await settle();
      expect(notify.success).toHaveBeenCalledWith('The sender’s secret is in use');
      expect(over('webhook-secret')).toBeNull();
      // The next rotation starts empty.
      await openRow(by('rotate-secret'));
      expect(over('own-secret-value')).toBeNull();
      expect(overlay()?.innerHTML).not.toContain(secret);
    });

    it('says a secret older than 90 days is due for a rotation, and until when the last one works', async () => {
      const { by } = await create(
        WebhookSetup,
        aWebhookSystem({
          webhook: {
            ...aWebhookSystem().webhook!,
            secretSetAt: '2020-01-01T00:00:00Z',
            previousUntil: '2026-12-16T08:00:00Z',
          },
        }),
      );
      expect(words(by('rotate-secret'))).toMatch(
        /^Secret Set .*2020.*\. Rotate it, it is older than 90 days\. The one before it works until .+$/,
      );
    });

    it('rotates the secret after a confirmation, and shows the new one once', async () => {
      const { fixture, by } = await create(WebhookSetup, aWebhookSystem());
      const rotated = vi.fn();
      fixture.componentInstance.rotatedSecret.subscribe(rotated);
      await openRow(by('rotate-secret'));
      expect(words(overlay())).toContain('The old one works for 24 more hours');
      await click(over('confirm-rotate-secret'));
      http
        .expectOne({ method: 'POST', url: `${API}/webhook/rotate` })
        .flush({ secret: 'whsec_bmV3LXNlY3JldA', previousUntil: '2026-10-13T08:00:00Z' }); // gitleaks:allow (test fixture)
      await settle();
      expect(rotated).toHaveBeenCalledOnce();
      expect(words(over('webhook-secret'))).toBe('whsec_bmV3LXNlY3JldA');
      expect(words(over('webhook-secret-once'))).toContain('The previous one still works until');
      // It is gone once closed, so the person says first that they have it.
      const done = over<HTMLButtonElement>('rotated-done')!;
      expect(done.disabled).toBe(true);
      await click(document.querySelector<HTMLElement>('#webhook-secret-copied'));
      expect(done.disabled).toBe(false);
      await click(done);
      expect(over('webhook-secret')).toBeNull();
    });

    it('stops the current secret at once when asked to', async () => {
      const { by } = await create(WebhookSetup, aWebhookSystem());
      await openRow(by('rotate-secret'));
      await click(over('revoke-previous'));
      expect(words(overlay())).toContain('The old one stops now');
      await click(over('confirm-rotate-secret'));
      const req = http.expectOne({ method: 'POST', url: `${API}/webhook/rotate` });
      expect(req.request.body).toEqual({ revokePrevious: true });
      req.flush({ secret: 'whsec_bmV3LXNlY3JldA', previousUntil: null }); // gitleaks:allow (test fixture)
      await settle();
      expect(words(over('webhook-secret-once'))).not.toContain('still works until');
    });

    it('opens the system’s own form for the proof and the rate', async () => {
      const { fixture, by } = await create(WebhookSetup, aWebhookSystem());
      const edit = vi.fn();
      fixture.componentInstance.changeSettings.subscribe(edit);
      await openRow(by('webhook-scheme-shown'));
      await openRow(by('webhook-rate'));
      expect(edit).toHaveBeenCalledTimes(2);
    });

    it('lets a member read it, and change nothing', async () => {
      const { el, by } = await create(WebhookSetup, aWebhookSystem(), false);
      for (const id of ['rotate-secret', 'webhook-scheme-shown', 'webhook-rate']) {
        expect(by(id)?.querySelector('button'), id).toBeNull();
      }
      expect(words(el)).toContain('Delivery URL');
    });
  });

  describe('FeedSetup', () => {
    it('says what a condition can look at, and that no token is stored', async () => {
      const { by } = await create(FeedSetup, aFeedSystem());
      expect(words(by('feed-token'))).toBe('Token None: read as a public feed');
      await openRow(by('feed-fields'));
      expect(words(by('feed-fields'))).toContain('/title, /link,');
    });

    it('stores a token for a feed that is not public, the way the feed takes it', async () => {
      const { fixture, by } = await create(FeedSetup, aFeedSystem());
      const stored = vi.fn();
      fixture.componentInstance.tokenStored.subscribe(stored);
      await openRow(by('feed-token'));
      const save = () => over<HTMLButtonElement>('feed-token-save')!;
      const field = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`);
      const submit = async () => {
        submitForm(document.querySelector('#feed-token-form'));
        await settle();
      };
      expect(words(over('feed-token-dialog'))).toContain('sends it to cve.example.test only');
      expect(field('feed-token-value')!.type).toBe('password');
      expect(over('remove-feed-token')).toBeNull();
      expect(save().disabled).toBe(true);
      await choose('feed-token-scheme', 'HEADER');
      typeInto(field('feed-token-value'), ' feed-token-1 ');
      // A header of its own is not the one the other two ways send.
      typeInto(field('feed-token-header'), 'Authorization');
      await settle();
      expect(save().disabled).toBe(true);
      typeInto(field('feed-token-header'), 'PRIVATE-TOKEN');
      await settle();
      expect(save().disabled).toBe(false);
      await submit();
      const first = http.expectOne({ method: 'PUT', url: `${API}/feed/token` });
      expect(first.request.body).toEqual({
        scheme: 'HEADER',
        header: 'PRIVATE-TOKEN',
        token: 'feed-token-1',
      });
      first.flush(problem(409, 'CONFLICT'), { status: 409, statusText: 'Conflict' });
      await settle();
      expect(over('feed-token-error')).not.toBeNull();
      expect(stored).not.toHaveBeenCalled();
      // A password keeps the spaces around it.
      await choose('feed-token-scheme', 'BASIC');
      typeInto(field('feed-token-username'), ' reader ');
      await settle();
      await submit();
      const second = http.expectOne({ method: 'PUT', url: `${API}/feed/token` });
      expect(second.request.body).toEqual({
        scheme: 'BASIC',
        username: 'reader',
        token: ' feed-token-1 ',
      });
      second.flush(aFeedSystem());
      await settle();
      expect(stored).toHaveBeenCalledOnce();
      expect(over('feed-token-dialog')).toBeNull();
    });

    it('says how a stored token is sent, never the token, and removes it once confirmed', async () => {
      const { fixture, by } = await create(
        FeedSetup,
        aFeedSystem({
          feedToken: { scheme: 'BASIC', username: 'reader', setAt: '2026-12-30T08:00:00Z' },
        }),
      );
      const removed = vi.fn();
      fixture.componentInstance.tokenRemoved.subscribe(removed);
      expect(words(by('feed-token'))).toContain('A password, with the username reader, stored');
      await openRow(by('feed-token'));
      await click(over('remove-feed-token'));
      http.expectNone({ method: 'DELETE', url: `${API}/feed/token` });
      await click(over('confirm-remove-feed-token'));
      http.expectOne({ method: 'DELETE', url: `${API}/feed/token` }).flush(null);
      await settle();
      expect(removed).toHaveBeenCalledOnce();
    });

    it('tells a member of no token', async () => {
      const { by } = await create(FeedSetup, aFeedSystem(), false);
      expect(by('feed-token')).toBeNull();
      expect(by('feed-fields')).not.toBeNull();
    });
  });

  describe('WebhookMapping', () => {
    const field = (el: HTMLElement, key: string) =>
      el.querySelector<HTMLInputElement>(`#mapping-${key}`)!;

    async function save(el: HTMLElement): Promise<void> {
      submitForm(el.querySelector('#mapping-form'));
      await settle();
    }

    it('shows the saved mapping, and saves it whole', async () => {
      const { fixture, el } = await create(WebhookMapping, aWebhookSystem());
      const saved = vi.fn();
      fixture.componentInstance.saved.subscribe(saved);
      expect(field(el, 'subjectKey').value).toBe('/issue/key');
      expect(fixture.componentInstance.dirty()).toBe(false);
      typeInto(field(el, 'text'), '/comment/body');
      await settle();
      expect(fixture.componentInstance.dirty()).toBe(true);
      await save(el);
      const req = http.expectOne({ method: 'PATCH', url: API });
      expect(req.request.body.webhook.mapping).toMatchObject({
        event: '/action',
        subjectKey: '/issue/key',
        text: '/comment/body',
        actorId: null,
      });
      req.flush(aWebhookSystem());
      await settle();
      expect(saved).toHaveBeenCalledOnce();
      expect(notify.success).toHaveBeenCalledWith('The mapping is saved');
    });

    it('shows what each value is in the last delivery, as it is typed', async () => {
      const { fixture, el, by } = await create(WebhookMapping, aWebhookSystem());
      expect(words(by('mapping-subjectTitle-found'))).toBe('');
      // What it reads belongs to the field, for a screen reader.
      expect(field(el, 'subjectTitle').getAttribute('aria-describedby')).toBe(
        'mapping-subjectTitle-found',
      );
      fixture.componentRef.setInput('latest', aWebhookDelivery());
      await settle();
      expect(words(by('mapping-subjectTitle-found'))).toBe('Disk full');
      typeInto(field(el, 'text'), '/issue/key');
      await settle();
      expect(words(by('mapping-text-found'))).toBe('OPS-7');
    });

    it('refuses a pointer that is none before sending, and names the field the server refused', async () => {
      const { el, by } = await create(WebhookMapping, aWebhookSystem());
      typeInto(field(el, 'event'), 'action');
      await settle();
      expect(words(by('mapping-event-found'))).toContain('A JSON Pointer');
      expect(field(el, 'event').getAttribute('aria-invalid')).toBe('true');
      await save(el);
      http.expectNone((r) => r.method === 'PATCH');

      typeInto(field(el, 'event'), '/action');
      typeInto(field(el, 'actorId'), '/user/id');
      await settle();
      await save(el);
      http
        .expectOne({ method: 'PATCH', url: API })
        .flush(
          problem(400, 'MAPPING_INVALID', 'mapping.actorId is not a JSON Pointer (RFC 6901)'),
          { status: 400, statusText: 'Bad Request' },
        );
      await settle();
      expect(words(by('mapping-actorId-found'))).toContain('Not a JSON Pointer');
    });

    it.each`
      case                     | answer                                                       | part                  | shows
      ${'the values it reads'} | ${aWebhookMapped()}                                          | ${'mapping-triggers'} | ${'Ops triage would fire'}
      ${'no trigger yet'}      | ${aWebhookMapped({ triggers: [] })}                          | ${'mapping-triggers'} | ${'No trigger starts on it yet'}
      ${'a failure'}           | ${aWebhookMapped({ failure: 'deliveryId reads an object' })} | ${'mapping-failure'}  | ${'The mapping cannot read this body deliveryId reads an object'}
    `('tries a sample delivery: $case', async ({ answer, part, shows }) => {
      const { fixture } = await create(WebhookMapping, aWebhookSystem());
      fixture.componentInstance.openTry();
      await settle();
      const run = over<HTMLButtonElement>('mapping-try-run')!;
      expect(run.disabled).toBe(true);
      typeInto(
        document.querySelector<HTMLTextAreaElement>('#mapping-sample'),
        '{"action":"opened","issue":{"key":"OPS-7","title":"Disk full"}}',
      );
      await settle();
      await click(run);
      const req = http.expectOne({ method: 'POST', url: `${API}/webhook/map` });
      expect(req.request.body).toEqual({
        action: 'opened',
        issue: { key: 'OPS-7', title: 'Disk full' },
      });
      req.flush(answer);
      await settle();
      expect(words(over(part))).toContain(shows);
    });

    it.each`
      sample      | says
      ${'{oops'}  | ${'This is not JSON.'}
      ${'[1, 2]'} | ${'A delivery’s body is a JSON object'}
    `('refuses a sample that is no object: $sample', async ({ sample, says }) => {
      const { fixture } = await create(WebhookMapping, aWebhookSystem());
      fixture.componentInstance.openTry();
      await settle();
      const area = document.querySelector<HTMLTextAreaElement>('#mapping-sample');
      typeInto(area, sample);
      await settle();
      await click(over('mapping-try-run'));
      expect(words(area?.closest('app-field'))).toContain(says);
      http.expectNone((r) => r.url.endsWith('/webhook/map'));
    });

    it('starts a try from the last delivery, and says what is not saved yet', async () => {
      const { fixture, el } = await create(WebhookMapping, aWebhookSystem());
      fixture.componentRef.setInput('latest', aWebhookDelivery());
      typeInto(field(el, 'text'), '/comment/body');
      await settle();
      fixture.componentInstance.openTry();
      await settle();
      const area = document.querySelector<HTMLTextAreaElement>('#mapping-sample')!;
      expect(JSON.parse(area.value)).toEqual(aWebhookDelivery().body);
      expect(words(area.closest('app-field'))).toContain('The last delivery.');
      expect(words(over('mapping-try-saved'))).toContain('a try uses the saved mapping');
    });

    it('lets a member read the mapping', async () => {
      const { el } = await create(WebhookMapping, aWebhookSystem(), false);
      expect(field(el, 'event').readOnly).toBe(true);
    });
  });

  describe('WebhookDeliveries', () => {
    async function answer(page: object, cursor: string | null = null): Promise<void> {
      http
        .expectOne(
          (r) => r.url === `${API}/webhook/deliveries` && r.params.get('cursor') === cursor,
        )
        .flush({ nextCursor: null, ...page });
      await settle();
    }

    it('lists the deliveries newest first, and opens one with its body', async () => {
      const { el } = await create(WebhookDeliveries, aWebhookSystem());
      await answer({
        items: [
          aWebhookDelivery(),
          aWebhookDelivery({
            id: 'd-2',
            status: 'MAPPING_FAILED',
            firings: 0,
            body: null,
            failure: 'subjectKey reads an array',
          }),
        ],
      });
      const rows = [...el.querySelectorAll<HTMLElement>('[data-testid=delivery]')];
      expect(rows).toHaveLength(2);
      expect(words(rows[0])).toContain('opened OPS-7');
      expect(words(rows[0])).toContain('Fired 1 trigger');
      expect(words(rows[1])).toContain('Not mapped: subjectKey reads an array');
      await openRow(rows[0]);
      expect(words(over('delivery-body'))).toContain('"Disk full"');
      await click(
        [...over('delivery-dialog')!.querySelectorAll('button')].find((b) => words(b) === 'Close'),
      );
      await openRow(rows[1]);
      expect(words(over('delivery-dialog'))).toContain('Its body is gone');
      expect(over('delivery-body')).toBeNull();
    });

    it('counts the last 7 days from the first page, for the tab too', async () => {
      const { fixture, by } = await create(WebhookDeliveries, aWebhookSystem());
      const summaries: DeliveriesSummary[] = [];
      fixture.componentInstance.summary.subscribe((summary) => summaries.push(summary));
      const week = { since: '2026-10-08T08:00:00Z', deliveries: 40, failed: 1, refused: 3 };
      await answer({ items: [aWebhookDelivery()], nextCursor: 'page-2', lastSevenDays: week });
      expect(words(by('deliveries-week'))).toBe('40 in 7 days, 1 not mapped, 3 refused');
      expect(summaries.at(-1)).toMatchObject({ count: '40', lastSevenDays: week });

      // The next page counts nothing again: the first page's week stays.
      await click(by('deliveries-more'));
      await answer({ items: [aWebhookDelivery({ id: 'd-2' })] }, 'page-2');
      expect(summaries.at(-1)).toMatchObject({ count: '40', lastSevenDays: week });
      expect(words(by('deliveries-week'))).toContain('40 in 7 days');
    });

    it('hands a feed’s state to the page, and asks it to read the feed', async () => {
      const { fixture, by } = await create(WebhookDeliveries, aFeedSystem());
      const summaries: DeliveriesSummary[] = [];
      const read = vi.fn();
      fixture.componentInstance.summary.subscribe((summary) => summaries.push(summary));
      fixture.componentInstance.read.subscribe(read);
      const feed = {
        reading: true,
        failures: 1,
        items: 12,
        lastReadAt: '2026-12-16T09:00:00Z',
        lastError: 'The feed answered 503',
        lastErrorAt: '2026-12-16T09:00:00Z',
      };
      await answer({ items: [], feed });
      expect(summaries.at(-1)).toMatchObject({ feed });
      expect(words(by('deliveries-empty'))).toBe(
        'None yet. Each item the feed lists after its first read will be one.',
      );
      await click(by('deliveries-reload'));
      expect(read).toHaveBeenCalledOnce();
    });

    it('says when none came yet, and looks again when asked', async () => {
      const { by } = await create(WebhookDeliveries, aWebhookSystem());
      await answer({ items: [] });
      expect(words(by('deliveries-empty'))).toContain('None yet.');
      await click(by('deliveries-reload'));
      await answer({ items: [aWebhookDelivery()] });
      expect(by('deliveries-empty')).toBeNull();
      expect(by('delivery')).not.toBeNull();
    });
  });
});
