import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { CurrentUser } from '../../api/generated/models';
import { THEME_STORAGE_KEY } from '../../core/theme';
import { aMembership } from '../../testing/fixtures';
import { closePage, openPage, type OpenPage } from '../../testing/open-page';
import { type Answer, Refuse } from '../../testing/serve';
import { currentUser } from '../../testing/test-helpers';
import { words } from '../../testing/words';
import { Profile } from './profile';

const TOKEN = {
  id: 't1',
  name: 'Laptop',
  scope: 'READ',
  createdAt: '2026-09-01T10:00:00Z',
  expiresAt: '2026-09-02T10:00:00Z',
};
const GRANT = {
  id: 'g1',
  client: { clientId: 'claude', name: 'Claude' },
  companyId: 'c1',
  companyName: 'Acme',
  scopes: ['tinfirm:read'],
  grantedAt: '2026-10-07T08:00:00Z',
};
const READS: Record<string, Answer> = {
  'GET /api/me/tokens': [TOKEN],
  'GET /api/me/oauth/grants': [GRANT],
  'GET /api/me/gmail/links': { items: [] },
  'GET /api/system/info': { version: '1.1.0' },
};

describe('Profile', () => {
  let page: OpenPage<Profile>;

  const open = async (rem = 24, user: Partial<CurrentUser> = {}) => {
    page = await openPage(Profile, READS, { rem, user: currentUser(user) });
  };
  const theme = (value: string) => page.el.querySelector<HTMLInputElement>(`#theme-${value}`)!;

  afterEach(() => {
    closePage(page);
    localStorage.clear();
    document.documentElement.classList.remove('dark');
  });

  it('on a phone, leads to the tokens and the apps, each with how they stand', async () => {
    await open();
    expect(words(page.el.querySelector('h2'))).toBe('Me Myself');
    expect(page.find('to-tokens')!.getAttribute('href')).toBe('/me/tokens');
    expect(words(page.find('to-tokens'))).toBe('Access tokens 1 expired · 1 in all');
    expect(page.find('to-apps')!.getAttribute('href')).toBe('/me/apps');
    expect(words(page.find('to-apps'))).toBe('Connected apps Claude');
    expect(page.find('token-t1')).toBeNull();
  });

  it('on a wide screen, shows both beside the profile', async () => {
    await open(64);
    expect(page.find('to-tokens')).toBeNull();
    expect(page.find('token-t1')).not.toBeNull();
    expect(page.find('grant-g1')).not.toBeNull();
    await page.click(page.find('new-token'));
    expect(page.find('new-token-panel')).not.toBeNull();
  });

  it('names the reader’s companies with their role in each', async () => {
    await open(24, {
      memberships: [
        aMembership('OWNER', { companyId: 'c1', companyName: 'Acme' }),
        aMembership('VIEWER', { companyId: 'c2', companyName: 'Beta Labs' }),
      ],
    });
    expect(words(page.find('companies'))).toContain('Acme as Owner, Beta Labs as Viewer');
    expect(
      [...page.find('companies')!.querySelectorAll('a')].map((a) => a.getAttribute('href')),
    ).toEqual(['/c/c1/inbox', '/c/c2/inbox']);
  });

  it('opens the panel for the password of a local user', async () => {
    await open();
    await page.click(page.find('password'));
    expect(page.find('password-panel')).not.toBeNull();
  });

  it('sends a user of an identity provider there for their password', async () => {
    await open(24, { authSource: 'OIDC' });
    expect(page.find('password')).toBeNull();
    expect(words(page.find('sso-password-note'))).toContain('with your identity provider');
  });

  it('says which version runs, and keeps the theme of this browser', async () => {
    await open();
    expect(words(page.find('version'))).toBe('Tinfirm 1.1.0');
    expect(theme('device').checked).toBe(true);
    await page.click(theme('dark'));
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    await page.click(theme('device'));
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it('logs out here even when the server cannot be told', async () => {
    await open();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await page.click(page.find('log-out'), { 'POST /api/auth/logout': new Refuse(503, 'DOWN') });
    expect(page.notify.error).toHaveBeenCalledWith(
      'Logged out on this device only',
      expect.anything(),
    );
    expect(navigate).toHaveBeenCalledWith(['/login']);
  });
});
