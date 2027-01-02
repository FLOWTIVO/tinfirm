import type { Role } from '../../../api/generated/models';
import { closePage, type OpenPage } from '../../../testing/open-page';
import { Refuse } from '../../../testing/serve';
import { openSection } from '../../../testing/settings-section';
import { words } from '../../../testing/words';
import { ChatRatesSetting, rateError } from './chat-rates-setting';

const CHAT = '/api/companies/c1/chat-settings';
const COMPANY = '/api/companies/c1/settings';
const MODEL = {
  perMinute: '20',
  perDay: '200',
  eventsPerMinute: '600',
  webhookDefault: '60',
  webhookMax: '600',
};
const CHAT_SAVED = {
  messagesPerUserPerMinute: 20,
  messagesPerUserPerDay: 200,
  eventsPerSystemPerMinute: 600,
  version: 3,
};
const COMPANY_SAVED = {
  triggerFiringsPerHour: { default: 10, max: 100 },
  webhookDeliveriesPerMinute: { default: 60, max: 600 },
  version: 5,
};

describe('rateError', () => {
  it.each`
    key                  | value    | error
    ${'perMinute'}       | ${'20'}  | ${null}
    ${'perMinute'}       | ${'601'} | ${'A whole number from 1 to 600.'}
    ${'perDay'}          | ${'0'}   | ${'A whole number from 1 to 10,000.'}
    ${'eventsPerMinute'} | ${'1.5'} | ${'A whole number from 1 to 6,000.'}
    ${'webhookDefault'}  | ${''}    | ${'A whole number from 1 to 6,000.'}
    ${'webhookDefault'}  | ${'700'} | ${'At most the maximum.'}
  `('$key $value: $error', ({ key, value, error }) => {
    expect(rateError({ ...MODEL, [key]: value }, key)).toBe(error);
  });
});

describe('ChatRatesSetting', () => {
  let page: OpenPage<ChatRatesSetting>;

  const open = async (role: Role = 'ADMIN') => {
    page = await openSection(
      ChatRatesSetting,
      'limits',
      { [`GET ${CHAT}`]: CHAT_SAVED, [`GET ${COMPANY}`]: COMPANY_SAVED },
      { role },
    );
  };
  const field = (key: string) => page.find<HTMLInputElement>(`rate-${key}`)!;
  const save = () => page.find<HTMLButtonElement>('chat-rates-save');
  const type = async (key: string, value: string) => {
    field(key).value = value;
    field(key).dispatchEvent(new Event('input'));
    await page.answer();
  };

  afterEach(() => closePage(page));

  it('shows the limits, and saves only what changed', async () => {
    await open();
    expect(field('perMinute').value).toBe('20');
    expect(field('webhookMax').value).toBe('600');
    expect(save()).toBeNull();

    await type('perMinute', '30');
    expect(words(page.find('unsaved-changes'))).toBe('Not saved yet: messages a minute');
    expect(words(field('perMinute').closest('app-number-row'))).toContain('Was 20');
    const saved = { ...CHAT_SAVED, messagesPerUserPerMinute: 30 };
    const first = await page.click(save(), { [`PUT ${CHAT}`]: { ...saved, version: 4 } });
    expect(first.map((req) => req.request.body)).toEqual([saved]);
    expect(page.notify.success).toHaveBeenCalledWith('The limits are saved');

    // The next save carries the version the answer brought.
    await type('perMinute', '40');
    const [again] = await page.click(save(), { [`PUT ${CHAT}`]: { ...saved, version: 5 } });
    expect(again.request.body.version).toBe(4);
  });

  it('saves the webhooks’ limits with the triggers’ as they are', async () => {
    await open();
    await type('webhookDefault', '30');
    await type('webhookMax', '300');
    const body = {
      triggerFiringsPerHour: { default: 10, max: 100 },
      webhookDeliveriesPerMinute: { default: 30, max: 300 },
      version: 5,
    };
    const [req] = await page.click(save(), { [`PUT ${COMPANY}`]: { ...body, version: 6 } });
    expect(req.request.body).toEqual(body);
  });

  it('reads the limits again when someone else saved first, and says so', async () => {
    await open();
    await type('perDay', '500');
    await page.click(save(), {
      [`PUT ${CHAT}`]: new Refuse(409, 'SETTINGS_CHANGED'),
      [`GET ${CHAT}`]: { ...CHAT_SAVED, version: 4 },
      [`GET ${COMPANY}`]: COMPANY_SAVED,
    });
    expect(words(page.find('chat-rates-error'))).toContain(
      'Someone changed these settings meanwhile.',
    );
    expect(field('perDay').value).toBe('200');
    expect(page.notify.success).not.toHaveBeenCalled();
  });

  it('says a limit out of range and sends nothing', async () => {
    await open();
    await type('webhookDefault', '700');
    expect(page.el.textContent).toContain('At most the maximum.');
    expect(words(page.find('unsaved-changes'))).toBe('Correct the marked limit first');
    expect(save()!.disabled).toBe(true);
    expect(await page.click(save())).toEqual([]);
  });

  it('discards the changes and shows the saved limits again', async () => {
    await open();
    await type('perDay', '500');
    expect(await page.click(page.find('discard-changes'))).toEqual([]);
    expect(field('perDay').value).toBe('200');
    expect(save()).toBeNull();
  });

  it('shows a member the limits read-only', async () => {
    await open('MEMBER');
    expect(field('perMinute').readOnly).toBe(true);
    expect(save()).toBeNull();
  });
});
