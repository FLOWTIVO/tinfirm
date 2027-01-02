import type { GmailLink, OAuthGrant, PersonalAccessToken } from '../../api/generated/models';
import { aMembership } from '../../testing/fixtures';
import {
  appsStanding,
  grantWords,
  isExpired,
  tokenCompanies,
  tokenEnd,
  tokensStanding,
} from './acts-as-you';

const NOW = new Date('2026-10-07T00:00:00Z');
const token = (expiresAt: string | null): PersonalAccessToken => ({
  id: 't1',
  name: 'Laptop',
  scope: 'READ',
  createdAt: '2026-09-01T10:00:00Z',
  expiresAt,
});
const LASTS = token('2099-01-01T00:00:00Z');
const SOON = token('2026-10-10T00:00:00Z');
const EXPIRED = token('2026-09-02T10:00:00Z');
const FOREVER = token(null);

describe('access tokens', () => {
  it('end when their expiry has passed, never without one', () => {
    expect([LASTS, SOON, EXPIRED, FOREVER].map((t) => isExpired(t, NOW))).toEqual([
      false,
      false,
      true,
      false,
    ]);
  });

  it('say when they end, in colour once it matters', () => {
    expect(tokenEnd(LASTS, NOW)).toEqual({ text: expect.stringMatching(/^Until .*2099/) });
    expect(tokenEnd(SOON, NOW)).toEqual({
      tone: 'warn',
      text: expect.stringMatching(/^Ends .*2026/),
    });
    expect(tokenEnd(EXPIRED, NOW)).toEqual({ tone: 'fail', text: 'Expired' });
    expect(tokenEnd(FOREVER, NOW)).toEqual({ text: 'Never ends' });
  });

  it('are counted in one line, led by those that need the reader', () => {
    expect(tokensStanding([], NOW)).toEqual({ text: 'None' });
    expect(tokensStanding([LASTS, FOREVER], NOW)).toEqual({ text: '2 tokens' });
    expect(tokensStanding([LASTS, SOON, EXPIRED], NOW)).toEqual({
      tone: 'warn',
      state: '1 ends soon',
      text: '3 in all',
    });
    expect(tokensStanding([SOON, SOON], NOW).state).toBe('2 end soon');
    expect(tokensStanding([EXPIRED], NOW)).toEqual({
      tone: 'fail',
      state: '1 expired',
      text: '1 in all',
    });
  });

  it('name the companies they reach (D9)', () => {
    const acme = aMembership('MEMBER', { companyId: 'c1', companyName: 'Acme' });
    const globex = aMembership('ADMIN', { companyId: 'c2', companyName: 'Globex' });
    expect(tokenCompanies({ companyIds: null }, [acme, globex])).toBe('Every company of yours');
    expect(tokenCompanies({ companyIds: ['c2'] }, [acme, globex])).toBe('Globex');
    expect(tokenCompanies({ companyIds: ['c9'] }, [acme])).toBe('No company of yours');
  });
});

describe('connected apps', () => {
  const grant = (name: string, scopes: OAuthGrant['scopes']) =>
    ({ client: { clientId: name, name }, scopes }) as OAuthGrant;
  const claude = grant('Claude', ['tinfirm:read', 'tinfirm:write']);

  it('say what the highest of their scopes allows', () => {
    expect(grantWords(claude)).toBe('Reads and writes');
    expect(grantWords(grant('x', ['tinfirm:read']))).toBe('Reads');
    expect(grantWords(grant('x', ['tinfirm:read', 'tinfirm:decide']))).toBe(
      'Reads, writes and decides',
    );
    expect(grantWords(grant('x', []))).toBe('May do nothing');
  });

  it('are named once, whatever companies they are in', () => {
    const link = { id: 'l1' } as GmailLink;
    expect(appsStanding([], [])).toBe('None');
    expect(appsStanding([claude, claude, grant('ChatGPT', [])], [link])).toBe(
      'Claude, ChatGPT and Gmail',
    );
  });
});
