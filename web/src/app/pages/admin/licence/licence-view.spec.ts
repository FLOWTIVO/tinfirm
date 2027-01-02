import type { Licence, LicenceFeature } from '../../../api/generated/models';
import {
  aCommunityLicence,
  aLicence,
  aLicenceKey,
  anEnterpriseLicence,
} from '../../../testing/fixtures';
import {
  companiesWords,
  endWords,
  enteredMessage,
  featuresLine,
  keyHeading,
  keyLine,
  nextKeyLine,
} from './licence-view';

describe('the words of a licence', () => {
  it.each<[Partial<Licence>, string]>([
    [{}, '31 March 2027, then 30 days of grace'],
    [
      { state: 'GRACE', graceEndsAt: '2027-04-30' },
      '31 March 2027. Paid features stop on 30 April 2027',
    ],
    [
      { state: 'EXPIRED', graceEndsAt: '2027-04-30' },
      '31 March 2027. Paid features stopped on 30 April 2027',
    ],
    [{ state: 'EXPIRED' }, '31 March 2027'],
    [{ endsAt: null }, ''],
  ])('say its end with %o', (overrides, text) => {
    expect(endWords(aLicence(overrides))).toBe(text);
  });

  it('say how many companies it allows', () => {
    expect([null, 1, 5].map(companiesWords)).toEqual(['As many as you need', 'One', 'Up to 5']);
  });

  it('name what people ask for first, and count the rest', () => {
    const features = (...of: LicenceFeature[]) => featuresLine({ features: of });
    expect(featuresLine(anEnterpriseLicence())).toBe('SAML sign-in, legal holds and 13 more');
    expect(featuresLine(aCommunityLicence())).toBe('Nothing: Community has no paid features');
    expect(features('SAML')).toBe('SAML sign-in');
    expect(features('SAML', 'LEGAL_HOLDS')).toBe('SAML sign-in and legal holds');
    expect(features('SIEM', 'HA', 'SCIM')).toMatch(/ and 1 more$/);
  });

  it('name a key by what it does', () => {
    const key = aLicenceKey();
    expect(keyLine(key)).toMatch(/^For Acme s\.r\.o\., entered on .* by Ivan Instance$/);
    expect(keyLine({ ...key, appliedByName: null })).not.toContain(' by ');
    expect(nextKeyLine(key)).toBe('Takes over on 1 April 2026, for 20 seats');
    expect(nextKeyLine({ ...key, seats: null })).toBe('Takes over on 1 April 2026');
    expect(keyHeading(key, new Date('2027-03-31T10:00:00Z'))).toBe('The key in force');
    expect(keyHeading(key, new Date('2027-04-02T10:00:00Z'))).toBe('The last key');
  });
});

describe('what entering a key did', () => {
  const v1 = aLicenceKey();

  it('names a first key, a replaced key and a next key', () => {
    expect(enteredMessage(null, { current: v1, next: null })[0]).toBe('Key entered');
    expect(enteredMessage(v1, { current: aLicenceKey({ rev: 2, seats: 30 }), next: null })).toEqual(
      ['Key replaced', 'Pro for Acme s.r.o., 30 seats, until 31 March 2027.'],
    );
    expect(
      enteredMessage(v1, {
        current: v1,
        next: aLicenceKey({ rev: 2, startsAt: '2027-04-01', endsAt: '2028-03-31' }),
      }),
    ).toEqual(['Next key entered', 'Pro for Acme s.r.o. takes over on 1 April 2027.']);
    expect(
      enteredMessage(null, { current: null, next: aLicenceKey({ startsAt: '2027-04-01' }) })[0],
    ).toBe('Next key entered');
  });
});
