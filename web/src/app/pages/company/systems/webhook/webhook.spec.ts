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
import { fakeNotify, problem, provideTestHttp, settle } from '../../../../testing/test-helpers';
import {
  type DeliveriesSummary,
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
    week                                          | line
    ${{ deliveries: 0, failed: 0, refused: 0 }}   | ${'No delivery in 7 days'}
    ${{ deliveries: 1, failed: 0, refused: 0 }}   | ${'1 delivery in 7 days'}
    ${{ deliveries: 312, failed: 2, refused: 0 }} | ${'312 deliveries in 7 days, 2 not mapped'}
    ${{ deliveries: 0, failed: 0, refused: 9 }}   | ${'No delivery in 7 days, 9 refused'}
  `('says the last 7 days as "$line"', ({ week, line }) => {
    expect(weekLine({ since: '2026-10-08T08:00:00Z', ...week })).toBe(line);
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
    status              | firings | label                   | tone
    ${'FIRED'}          | ${1}    | ${'Fired 1 trigger'}    | ${'success'}
    ${'FIRED'}          | ${2}    | ${'Fired 2 triggers'}   | ${'success'}
    ${'NO_TRIGGER'}     | ${0}    | ${'No trigger matched'} | ${'neutral'}
    ${'MAPPING_FAILED'} | ${0}    | ${'Mapping failed'}     | ${'destructive'}
  `('a $status delivery reads "$label"', ({ status, firings, label, tone }) => {
    expect(deliveryStatus({ status, firings })).toEqual({ label, tone });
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

describe('the webhook’s page', () => {
  let http: HttpTestingController;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  const overlay = () => document.querySelector('.cdk-overlay-container') as HTMLElement;
  const text = (node: Element | null | undefined) => node?.textContent?.replace(/\s+/g, ' ').trim();

  async function create<T>(type: Type<T>, system: ExternalSystem, canManage = true) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({ providers: [...provideTestHttp(), notifier.provider] });
    http = TestBed.inject(HttpTestingController);
    const fixture: ComponentFixture<T> = TestBed.createComponent(type);
    if ('companyId' in (fixture.componentInstance as object)) {
      fixture.componentRef.setInput('companyId', 'c1');
    }
    fixture.componentRef.setInput('system', system);
    if ('canManage' in (fixture.componentInstance as object)) {
      fixture.componentRef.setInput('canManage', canManage);
    }
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return {
      fixture,
      el,
      by: (id: string) => el.querySelector<HTMLElement>(`[data-testid=${id}]`),
    };
  }

  afterEach(() => {
    http.verify();
    overlay()?.replaceChildren();
  });

  describe('WebhookSetup', () => {
    it.each`
      case                   | system              | weaker   | proof                                 | rate
      ${'a secret header'}   | ${aWebhookSystem()} | ${true}  | ${'Secret in the X-Ops-Token header'} | ${'120'}
      ${'signed deliveries'} | ${SIGNED}           | ${false} | ${'Signed (Standard Webhooks)'}       | ${"60 (the company's default)"}
    `('shows the URL and $case', async ({ system, weaker, proof, rate }) => {
      const { by } = await create(WebhookSetup, system);
      expect(text(by('webhook-url'))).toBe(`https://tinfirm.acme.test/api/hooks/${IDS.hook}`);
      expect(!!by('webhook-weaker')).toBe(weaker);
      expect(text(by('webhook-scheme-shown'))).toBe(`Proof ${proof}`);
      expect(text(by('webhook-rate'))).toBe(`Deliveries a minute ${rate}`);
    });

    it('shows where a sender’s own signature, its id and its time are', async () => {
      const { by } = await create(WebhookSetup, LINEAR);
      expect(by('webhook-weaker')).toBeNull();
      const proof = text(by('webhook-scheme-shown'))!;
      expect(proof).toContain('Signed body, in the Linear-Signature header');
      expect(proof).toContain('Delivery id in the Linear-Delivery header');
      expect(proof).toContain('Sent at /webhookTimestamp: refused more than 5 minutes from now');
    });

    it('says what a sender without a time in its body leaves open', async () => {
      const { by } = await create(
        WebhookSetup,
        aWebhookSystem({
          webhook: { ...LINEAR.webhook!, signature: { header: 'X-Signature', encoding: 'HEX' } },
        }),
      );
      const proof = text(by('webhook-scheme-shown'))!;
      expect(proof).toContain('No header with a delivery id');
      expect(proof).toContain('a delivery of more than 7 days ago can be sent again');
    });

    it('takes the secret the sender made, and shows it nowhere', async () => {
      const { fixture, by } = await create(WebhookSetup, LINEAR);
      const secret = 'lin_wh_test-value-0001'; // gitleaks:allow (test fixture)
      by('rotate-secret')!.click();
      await settle();
      fixture.detectChanges();
      const at = <T extends HTMLElement>(id: string) =>
        overlay().querySelector<T>(`[data-testid=${id}]`)!;
      at<HTMLInputElement>('own-secret').click();
      await settle();
      fixture.detectChanges();
      const confirm = at<HTMLButtonElement>('confirm-rotate-secret');
      const typed = async (value: string) => {
        const input = at<HTMLInputElement>('own-secret-value');
        input.value = value;
        input.dispatchEvent(new Event('input'));
        await settle();
        fixture.detectChanges();
      };
      expect(at<HTMLInputElement>('own-secret-value').type).toBe('password');
      await typed('too short');
      expect(confirm.disabled).toBe(true);
      await typed(` ${secret} `);
      expect(confirm.disabled).toBe(false);
      confirm.click();
      await settle();
      const req = http.expectOne({ method: 'POST', url: `${API}/webhook/rotate` });
      expect(req.request.body).toEqual({ secret });
      req.flush({ secret: null, previousUntil: '2026-10-13T08:00:00Z' });
      await settle();
      fixture.detectChanges();
      expect(notify.success).toHaveBeenCalledWith('The sender’s secret is in use');
      expect(overlay().querySelector('[data-testid=webhook-secret]')).toBeNull();
      // The next rotation starts empty.
      by('rotate-secret')!.click();
      await settle();
      fixture.detectChanges();
      expect(at<HTMLInputElement>('own-secret').checked).toBe(false);
      expect(overlay().innerHTML).not.toContain(secret);
    });

    it('says a secret older than 90 days is due for a rotation', async () => {
      const { by } = await create(
        WebhookSetup,
        aWebhookSystem({
          webhook: { ...aWebhookSystem().webhook!, secretSetAt: '2020-01-01T00:00:00Z' },
        }),
      );
      expect(text(by('webhook-secret-age'))).toContain('rotate it: older than 90 days');
    });

    it('rotates the secret after a confirmation, and shows the new one once', async () => {
      const { fixture, by } = await create(WebhookSetup, aWebhookSystem());
      let rotated = 0;
      fixture.componentInstance.rotatedSecret.subscribe(() => rotated++);
      by('rotate-secret')!.click();
      await settle();
      fixture.detectChanges();
      expect(text(overlay())).toContain('The current one still works for 24 hours');
      overlay().querySelector<HTMLButtonElement>('[data-testid=confirm-rotate-secret]')!.click();
      await settle();
      http
        .expectOne({ method: 'POST', url: `${API}/webhook/rotate` })
        .flush({ secret: 'whsec_bmV3LXNlY3JldA', previousUntil: '2026-10-13T08:00:00Z' }); // gitleaks:allow (test fixture)
      await settle();
      fixture.detectChanges();
      expect(rotated).toBe(1);
      expect(text(overlay().querySelector('[data-testid=webhook-secret]'))).toBe(
        'whsec_bmV3LXNlY3JldA',
      );
      expect(text(overlay().querySelector('[data-testid=webhook-secret-once]'))).toContain(
        'The previous secret still works until',
      );
      overlay().querySelector<HTMLButtonElement>('[data-testid=rotated-done]')!.click();
      await settle();
      fixture.detectChanges();
      expect(overlay().querySelector('[data-testid=webhook-secret]')).toBeNull();
    });

    it('stops the current secret at once when asked to', async () => {
      const { fixture, by } = await create(WebhookSetup, aWebhookSystem());
      by('rotate-secret')!.click();
      await settle();
      fixture.detectChanges();
      const revoke = overlay().querySelector<HTMLInputElement>('[data-testid=revoke-previous]')!;
      expect(revoke.checked).toBe(false);
      revoke.click();
      await settle();
      fixture.detectChanges();
      expect(text(overlay())).toContain('The current one stops now');
      overlay().querySelector<HTMLButtonElement>('[data-testid=confirm-rotate-secret]')!.click();
      await settle();
      const req = http.expectOne({ method: 'POST', url: `${API}/webhook/rotate` });
      expect(req.request.body).toEqual({ revokePrevious: true });
      req.flush({ secret: 'whsec_bmV3LXNlY3JldA', previousUntil: null }); // gitleaks:allow (test fixture)
      await settle();
      fixture.detectChanges();
      expect(text(overlay().querySelector('[data-testid=webhook-secret-once]'))).not.toContain(
        'The previous secret still works until',
      );
    });

    it('shows a member no rotation', async () => {
      const { by } = await create(WebhookSetup, aWebhookSystem(), false);
      expect(by('rotate-secret')).toBeNull();
      expect(by('change-webhook')).toBeNull();
    });
  });

  describe('FeedSetup', () => {
    it('shows a feed’s URL, how often it is read and its items’ fields, and no secret', async () => {
      const { el, by } = await create(FeedSetup, aFeedSystem());
      expect(text(el.querySelector('h2'))).toBe('The feed');
      expect(text(by('feed-url'))).toBe('https://cve.example.test/feed.xml?lang=en');
      expect(text(by('feed-interval')?.querySelector('dd'))).toBe(
        'Every 10 minutes, while a trigger on it is active',
      );
      expect(text(by('feed-fields'))).toContain('/title, /link,');
      expect(by('change-feed')).not.toBeNull();
      expect(by('webhook-url')).toBeNull();
      expect(by('rotate-secret')).toBeNull();
      expect(text(by('feed-token'))).toContain('None: read as a public feed');
      expect(by('remove-feed-token')).toBeNull();
    });

    it('stores a token for a feed that is not public, the way the feed takes it', async () => {
      const { fixture, by } = await create(FeedSetup, aFeedSystem());
      const stored = vi.fn();
      fixture.componentInstance.tokenStored.subscribe(stored);
      by('set-feed-token')!.click();
      await settle();
      const dialog = () => document.body.querySelector('[data-testid=feed-token-dialog]')!;
      const save = () =>
        dialog().querySelector<HTMLButtonElement>('[data-testid=feed-token-save]')!;
      const type = async (id: string, value: string) => {
        const field = dialog().querySelector<HTMLInputElement>(`#${id}`)!;
        field.value = value;
        field.dispatchEvent(new Event('input'));
        await settle();
      };
      expect(text(dialog())).toContain('sends it to cve.example.test only');
      expect(dialog().querySelector<HTMLInputElement>('#feed-token-value')!.type).toBe('password');
      expect(save().disabled).toBe(true);
      const scheme = dialog().querySelector<HTMLSelectElement>('#feed-token-scheme')!;
      scheme.value = 'HEADER';
      scheme.dispatchEvent(new Event('change'));
      await settle();
      await type('feed-token-value', ' feed-token-1 ');
      // A header of its own is not the one the other two ways send.
      await type('feed-token-header', 'Authorization');
      expect(save().disabled).toBe(true);
      await type('feed-token-header', 'PRIVATE-TOKEN');
      save().click();
      await settle();
      const first = http.expectOne({ method: 'PUT', url: `${API}/feed/token` });
      expect(first.request.body).toEqual({
        scheme: 'HEADER',
        header: 'PRIVATE-TOKEN',
        token: 'feed-token-1',
      });
      first.flush(problem(409, 'CONFLICT'), { status: 409, statusText: 'Conflict' });
      await settle();
      expect(dialog().querySelector('[data-testid=feed-token-error]')).not.toBeNull();
      expect(stored).not.toHaveBeenCalled();
      // A password keeps the spaces around it.
      scheme.value = 'BASIC';
      scheme.dispatchEvent(new Event('change'));
      await settle();
      await type('feed-token-username', ' reader ');
      save().click();
      await settle();
      const second = http.expectOne({ method: 'PUT', url: `${API}/feed/token` });
      expect(second.request.body).toEqual({
        scheme: 'BASIC',
        username: 'reader',
        token: ' feed-token-1 ',
      });
      second.flush(aFeedSystem());
      await settle();
      expect(stored).toHaveBeenCalledOnce();
      expect(dialog()).toBeNull();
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
      expect(text(by('feed-token'))).toContain('A password, with the username reader');
      by('remove-feed-token')!.click();
      await settle();
      http.expectNone({ method: 'DELETE', url: `${API}/feed/token` });
      document.body
        .querySelector<HTMLButtonElement>('[data-testid=confirm-remove-feed-token]')!
        .click();
      await settle();
      http.expectOne({ method: 'DELETE', url: `${API}/feed/token` }).flush(null);
      await settle();
      expect(removed).toHaveBeenCalledOnce();
    });

    it('reads every 5 minutes unless set, and offers a member no change', async () => {
      const { by } = await create(FeedSetup, aFeedSystem({ pollIntervalSeconds: null }), false);
      expect(text(by('feed-interval')?.querySelector('dd'))).toBe(
        'Every 5 minutes, while a trigger on it is active',
      );
      expect(by('change-feed')).toBeNull();
      expect(by('feed-token')).toBeNull();
    });
  });

  describe('WebhookMapping', () => {
    it('shows the saved mapping, and saves it whole', async () => {
      const { fixture, el, by } = await create(WebhookMapping, aWebhookSystem());
      const field = (key: string) => el.querySelector<HTMLInputElement>(`#mapping-${key}`)!;
      expect(field('subjectKey').value).toBe('/issue/key');
      expect(by('mapping-save')?.hasAttribute('disabled')).toBe(true);
      field('text').value = '/comment/body';
      field('text').dispatchEvent(new Event('input'));
      fixture.detectChanges();
      by('mapping-save')!.click();
      await settle();
      const req = http.expectOne({ method: 'PATCH', url: API });
      expect(req.request.body.webhook.mapping).toMatchObject({
        event: '/action',
        subjectKey: '/issue/key',
        text: '/comment/body',
        actorId: null,
      });
      req.flush(aWebhookSystem());
      await settle();
      expect(notify.success).toHaveBeenCalledWith('The mapping is saved');
    });

    it('refuses a pointer that is none before sending, and names the field the server refused', async () => {
      const { fixture, el, by } = await create(WebhookMapping, aWebhookSystem());
      const field = (key: string) => el.querySelector<HTMLInputElement>(`#mapping-${key}`)!;
      field('event').value = 'action';
      field('event').dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(text(el.querySelector('hlm-field-error'))).toContain('A JSON Pointer');
      by('mapping-save')!.click();
      await settle();
      http.expectNone((r) => r.method === 'PATCH');

      field('event').value = '/action';
      field('event').dispatchEvent(new Event('input'));
      field('actorId').value = '/user/id';
      field('actorId').dispatchEvent(new Event('input'));
      fixture.detectChanges();
      by('mapping-save')!.click();
      await settle();
      http
        .expectOne({ method: 'PATCH', url: API })
        .flush(
          problem(400, 'MAPPING_INVALID', 'mapping.actorId is not a JSON Pointer (RFC 6901)'),
          {
            status: 400,
            statusText: 'Bad Request',
          },
        );
      await settle();
      fixture.detectChanges();
      expect(text(field('actorId').closest('[hlmField]'))).toContain('Not a JSON Pointer');
    });

    it.each`
      case                     | answer                                                       | shows
      ${'the fields it reads'} | ${aWebhookMapped()}                                          | ${'Ops triage: would fire'}
      ${'no trigger yet'}      | ${aWebhookMapped({ triggers: [] })}                          | ${'None on this system yet'}
      ${'a failure'}           | ${aWebhookMapped({ failure: 'deliveryId reads an object' })} | ${'The mapping cannot read this body: deliveryId reads an object'}
    `('tries a sample delivery: $case', async ({ answer, shows }) => {
      const { fixture, el } = await create(WebhookMapping, aWebhookSystem());
      const sample = el.querySelector<HTMLTextAreaElement>('#mapping-sample')!;
      sample.value = '{"action":"opened","issue":{"key":"OPS-7","title":"Disk full"}}';
      sample.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      el.querySelector<HTMLButtonElement>('[data-testid=mapping-try-run]')!.click();
      await settle();
      const req = http.expectOne({ method: 'POST', url: `${API}/webhook/map` });
      expect(req.request.body).toEqual({
        action: 'opened',
        issue: { key: 'OPS-7', title: 'Disk full' },
      });
      req.flush(answer);
      await settle();
      fixture.detectChanges();
      expect(text(el.querySelector('[data-testid=mapping-try]'))).toContain(shows);
    });

    it.each`
      sample      | says
      ${'{oops'}  | ${'This is not JSON.'}
      ${'[1, 2]'} | ${'A delivery’s body is a JSON object'}
    `('refuses a sample that is no object: $sample', async ({ sample, says }) => {
      const { fixture, el } = await create(WebhookMapping, aWebhookSystem());
      const area = el.querySelector<HTMLTextAreaElement>('#mapping-sample')!;
      area.value = sample;
      area.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      el.querySelector<HTMLButtonElement>('[data-testid=mapping-try-run]')!.click();
      await settle();
      fixture.detectChanges();
      expect(text(el.querySelector('[data-testid=mapping-try]'))).toContain(says);
      http.expectNone((r) => r.url.endsWith('/webhook/map'));
    });

    it('lets a member read the mapping, and try nothing', async () => {
      const { el, by } = await create(WebhookMapping, aWebhookSystem(), false);
      expect(el.querySelector<HTMLInputElement>('#mapping-event')!.readOnly).toBe(true);
      expect(by('mapping-save')).toBeNull();
      expect(by('mapping-try')).toBeNull();
    });
  });

  describe('WebhookDeliveries', () => {
    it('lists the deliveries newest first, and opens one’s body', async () => {
      const { fixture, el } = await create(WebhookDeliveries, aWebhookSystem());
      http
        .expectOne((r) => r.url === `${API}/webhook/deliveries`)
        .flush({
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
          nextCursor: null,
        });
      await settle();
      fixture.detectChanges();
      const rows = el.querySelectorAll<HTMLElement>('[data-testid=delivery]');
      expect(rows).toHaveLength(2);
      expect(text(rows[0])).toContain('opened OPS-7 Fired 1 trigger');
      rows[0].querySelector('button')!.click();
      fixture.detectChanges();
      expect(text(el.querySelector('[data-testid=delivery-body]'))).toContain('"Disk full"');
      rows[1].querySelector('button')!.click();
      fixture.detectChanges();
      expect(text(rows[1])).toContain('subjectKey reads an array');
      expect(text(rows[1])).toContain('Its body is gone after 24 hours.');
    });

    it('counts the last 7 days from the first page, for the tab and the health strip', async () => {
      const { fixture, el } = await create(WebhookDeliveries, aWebhookSystem());
      const summaries: DeliveriesSummary[] = [];
      fixture.componentInstance.summary.subscribe((summary) => summaries.push(summary));
      const week = { since: '2026-10-08T08:00:00Z', deliveries: 40, failed: 1, refused: 3 };
      http
        .expectOne((r) => r.url === `${API}/webhook/deliveries` && !r.params.has('cursor'))
        .flush({ items: [aWebhookDelivery()], nextCursor: 'page-2', lastSevenDays: week });
      await settle();
      fixture.detectChanges();
      expect(text(el.querySelector('[data-testid=deliveries-week]'))).toBe(
        '40 deliveries in 7 days, 1 not mapped, 3 refused',
      );
      expect(summaries.at(-1)).toMatchObject({ count: '40', lastSevenDays: week });

      // The next page counts nothing again: the first page's week stays.
      el.querySelector<HTMLButtonElement>('[data-testid=deliveries-more]')!.click();
      await settle();
      http
        .expectOne(
          (r) => r.url === `${API}/webhook/deliveries` && r.params.get('cursor') === 'page-2',
        )
        .flush({ items: [aWebhookDelivery({ id: 'd-2' })], nextCursor: null });
      await settle();
      fixture.detectChanges();
      expect(summaries.at(-1)).toMatchObject({ count: '40', lastSevenDays: week });
      expect(text(el.querySelector('[data-testid=deliveries-week]'))).toContain('40 deliveries');
    });

    it('hands a feed’s state to the health strip, and says its new items will be its deliveries', async () => {
      const { fixture, el } = await create(WebhookDeliveries, aFeedSystem());
      const summaries: DeliveriesSummary[] = [];
      fixture.componentInstance.summary.subscribe((summary) => summaries.push(summary));
      const feed = {
        reading: true,
        failures: 1,
        items: 12,
        lastReadAt: '2026-12-16T09:00:00Z',
        lastError: 'The feed answered 503',
        lastErrorAt: '2026-12-16T09:00:00Z',
      };
      http
        .expectOne((r) => r.url === `${API}/webhook/deliveries`)
        .flush({ items: [], nextCursor: null, feed });
      await settle();
      fixture.detectChanges();
      expect(summaries.at(-1)).toMatchObject({ feed });
      expect(text(el.querySelector('[data-testid=deliveries-empty]'))).toBe(
        'None yet. Each item the feed lists after its first read will be one.',
      );
    });

    it('says when none came yet', async () => {
      const { fixture, el } = await create(WebhookDeliveries, aWebhookSystem());
      http
        .expectOne((r) => r.url === `${API}/webhook/deliveries`)
        .flush({ items: [], nextCursor: null });
      await settle();
      fixture.detectChanges();
      expect(el.querySelector('[data-testid=deliveries-empty]')).not.toBeNull();
    });
  });
});
