import { TestBed } from '@angular/core/testing';
import type { AdminLicence, Licence } from '../../../api/generated/models';
import { LicenceState } from '../../../core/licence';
import {
  aCommunityLicence,
  aLicence,
  aLicenceKey,
  anAdminLicence,
} from '../../../testing/fixtures';
import { closePage, openPage, type OpenPage, overlay } from '../../../testing/open-page';
import { type Answer, Refuse } from '../../../testing/serve';
import { submitForm, typeInto } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { LicencePage } from './licence';

const URL = '/api/admin/licence';
const KEY = 'TINFIRM1.bGljZW5jZS0wMDQy.c2lnbmF0dXJl'; // gitleaks:allow (test fixture)

const NO_KEYS: AdminLicence = { current: null, next: null };

describe('LicencePage', () => {
  let page: OpenPage<LicencePage>;

  const open = async (licence: Licence = aLicence(), keys: Answer = anAdminLicence()) => {
    page = await openPage(LicencePage, { [`GET ${URL}`]: keys }, { licence });
  };
  const text = (id: string) => words(page.find(id));
  const input = () => page.find<HTMLTextAreaElement>('licence-key-input')!;
  const paste = (value: string, answer?: Answer) => {
    typeInto(input(), value);
    submitForm(overlay()!.querySelector('#enter-key-form'));
    return page.answer(answer === undefined ? {} : { [`PUT ${URL}`]: answer });
  };

  afterEach(() => closePage(page));

  it('shows the edition, state, end and seats, and reads the licence again', async () => {
    await open();
    expect(text('licence-edition')).toBe('Pro');
    expect(text('licence-state')).toBe('Active');
    expect(text('licence-seats')).toContain('12 of 20 seats');
    expect(text('licence-ends')).toBe('Ends 31 March 2027, then 30 days of grace');
    expect(text('licence-features')).toContain('What it unlocks');
    expect(page.find('licence-notice')).toBeNull();
    expect(page.find('licence-stopped')).toBeNull();
    expect(TestBed.inject(LicenceState).reload).toHaveBeenCalled();
  });

  it('says what goes on and what stops while the licence is in grace', async () => {
    await open(aLicence({ state: 'GRACE', endsAt: '2026-10-10', graceEndsAt: '2026-11-09' }));
    expect(text('licence-ends')).toBe(
      'Ended 10 October 2026. Paid features stop on 9 November 2026',
    );
    expect(page.find('licence-notice')).not.toBeNull();
    expect(text('licence-kept')).toContain('Everyone’s role; no seat is checked');
    expect(text('licence-stopped')).toContain('What stops on 9 November 2026');
  });

  it('shows the key in force and the next one, never the key itself, and no remove', async () => {
    await open(
      aLicence(),
      anAdminLicence({
        next: aLicenceKey({ rev: 2, seats: 25, startsAt: '2027-04-01', endsAt: '2028-03-31' }),
      }),
    );
    expect(text('current-key')).toMatch(/^The key in force For Acme s\.r\.o\., entered on/);
    expect(text('current-key')).toContain('LIC-2026-0042, revision 1');
    expect(text('current-key')).toContain('1 April 2026 to 31 March 2027');
    expect(text('current-key')).toContain('by Ivan Instance');
    expect(text('next-key')).toContain('Takes over on 1 April 2027, for 25 seats');
    expect(page.el.textContent).not.toContain('bGljZW5jZS0wMDQy');
    expect(page.el.textContent).not.toContain('Remove');
  });

  it('says Community without a key', async () => {
    await open(aCommunityLicence(), NO_KEYS);
    expect(text('licence-edition')).toBe('Community');
    expect(text('licence-state')).toBe('No licence');
    expect(text('licence-features')).toContain('Community has no paid features');
    expect(text('no-key')).toContain('No key in force');
    expect(page.find('current-key')).toBeNull();
  });

  it('enters a pasted key without the spaces a mail added, and shows the keys it answers', async () => {
    await open(aCommunityLicence(), NO_KEYS);
    await page.click(page.find('paste-key'));
    const [put] = await paste(`  ${KEY.slice(0, 20)}\n${KEY.slice(20)}  \n`, anAdminLicence());
    expect(put.request.body).toEqual({ key: KEY });
    expect(page.notify.success).toHaveBeenCalledWith(
      'Key entered',
      'Pro for Acme s.r.o., 20 seats, until 31 March 2027.',
    );
    expect(TestBed.inject(LicenceState).reload).toHaveBeenCalledTimes(2);
    expect(page.find('licence-key-panel')).toBeNull();
    expect(text('current-key')).toContain('LIC-2026-0042');

    await page.click(page.find('paste-key'));
    expect(input().value).toBe('');
  });

  it('enters nothing until it knows the key in force', async () => {
    await open(aLicence(), new Refuse(500, 'INTERNAL'));
    expect(page.find<HTMLButtonElement>('paste-key')!.disabled).toBe(true);
    await page.click(page.button('Try again'), { [`GET ${URL}`]: anAdminLicence() });
    expect(page.find<HTMLButtonElement>('paste-key')!.disabled).toBe(false);
  });

  it('asks for the whole key before it sends anything', async () => {
    await open();
    await page.click(page.find('paste-key'));
    expect(await paste('   ')).toEqual([]);
    expect(text('licence-key-panel')).toContain('Paste the licence key first.');
    expect(await paste('Dear customer, here is your key')).toEqual([]);
    expect(text('licence-key-panel')).toContain('A licence key starts with TINFIRM1.');
  });

  it.each([
    [400, 'LICENCE_KEY_INVALID', undefined, 'This is not a valid licence key'],
    [409, 'LICENCE_KEY_EXPIRED', undefined, 'This key has already ended.'],
    [
      409,
      'LICENCE_KEY_SUPERSEDED',
      undefined,
      'This key is the one in force, or an older revision of its licence.',
    ],
    [
      409,
      'LICENCE_SEATS_TOO_FEW',
      { required: 14, licensed: 10 },
      '14 people hold a seat, and the key licenses 10 seats. Make some Members Viewers first',
    ],
  ])('says %s %s in plain words', async (status, code, details, sentence) => {
    await open();
    await page.click(page.find('paste-key'));
    await paste(KEY, new Refuse(status, code, { details }));
    expect(text('licence-key-panel')).toContain(sentence);
    // The key stays, to be corrected or sent again.
    expect(input().value).toBe(KEY);
  });
});
