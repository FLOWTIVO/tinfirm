import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type {
  PersonalAccessTokenCreated,
  PersonalAccessTokenCreateRequest,
} from '../../api/generated/models';
import { aCurrentUser, aMembership } from '../../testing/fixtures';
import { closePage, openPage, type OpenPage, overlay } from '../../testing/open-page';
import { type Answer, Refuse } from '../../testing/serve';
import { submitForm, typeInto } from '../../testing/test-helpers';
import { words } from '../../testing/words';
import {
  CreateTokenPanel,
  EXPIRY_CHOICES,
  expiresAtFor,
  tokenExpiresAt,
} from './create-token-panel';

const TOKEN = 'tfp_0123456789abcdefghijklmnopqrstuvwxyzABCDEFG';

const CREATED: PersonalAccessTokenCreated = {
  token: TOKEN,
  personalAccessToken: {
    id: 't1',
    name: 'Laptop',
    scope: 'WRITE',
    createdAt: '2026-10-07T10:00:00Z',
    expiresAt: '2027-01-05T10:00:00Z',
    lastUsedAt: null,
  },
  ownerNotice: {
    companies: [
      { companyId: 'c1', companyName: 'Acme', owners: ['Ann Owner', 'Bob Owner'] },
      { companyId: 'c2', companyName: 'Globex', owners: ['Cleo Owner'] },
    ],
  },
};

describe('expiresAtFor', () => {
  it('adds whole days, or gives null for no expiry', () => {
    const now = new Date('2026-10-07T10:00:00Z');
    expect(expiresAtFor(30, now)).toBe('2026-11-06T10:00:00.000Z');
    expect(expiresAtFor(0, now)).toBeNull();
  });

  it('leaves a token’s longest expiry, 90 days, to the server’s clock', () => {
    const now = new Date('2026-10-07T10:00:00Z');
    expect(tokenExpiresAt(30, now)).toBe('2026-11-06T10:00:00.000Z');
    expect(tokenExpiresAt(90, now)).toBeNull();
    // No token lives longer than 90 days, and none without an expiry (D9).
    expect(EXPIRY_CHOICES.map((c) => c.value)).toEqual(['7', '30', '90']);
  });
});

const ACME = aMembership('MEMBER', { companyId: 'c1', companyName: 'Acme' });
const GLOBEX = aMembership('ADMIN', { companyId: 'c2', companyName: 'Globex' });
const PASSWORD = 'correct horse battery staple';

describe('CreateTokenPanel', () => {
  let page: OpenPage<CreateTokenPanel>;
  let created: string[];

  const start = async (authSource: 'LOCAL' | 'OIDC' = 'LOCAL', memberships = [ACME, GLOBEX]) => {
    page = await openPage(
      CreateTokenPanel,
      {},
      { inputs: { open: true }, user: aCurrentUser({ authSource, memberships }) },
    );
    created = [];
    page.fixture.componentInstance.tokenCreated.subscribe((token) => created.push(token.id));
  };
  const inPanel = <E extends HTMLElement>(selector: string) =>
    overlay()!.querySelector<E>(selector);
  const text = (id: string) => words(page.find(id));
  const pick = (id: string) => page.click(inPanel(`#${id}`));
  const some = async () => {
    const select = inPanel<HTMLSelectElement>('#token-companies')!;
    select.value = 'some';
    select.dispatchEvent(new Event('change'));
    await page.answer();
  };
  const create = async (name: string, answer?: Answer, password = PASSWORD) => {
    typeInto(inPanel('#token-name'), name);
    if (password) typeInto(inPanel('#token-current-password'), password);
    await page.answer();
    submitForm(inPanel('#create-token-form'));
    return page.answer(answer === undefined ? {} : { 'POST /api/me/tokens': answer });
  };

  afterEach(() => closePage(page));

  it('says what each scope allows as it is picked, Read for 90 days in every company first', async () => {
    await start();
    const allows = () => words(inPanel('#token-scope-help'));
    expect(words(page.find('scope-picker'))).toBe('Read Write Decide');
    expect(inPanel<HTMLInputElement>('#token-scope-READ')!.checked).toBe(true);
    expect(allows()).toContain('Read your conversations');
    await pick('token-scope-WRITE');
    expect(allows()).toContain('It never decides.');
    await pick('token-scope-DECIDE');
    expect(allows()).toContain('approve or deny');
    expect(inPanel<HTMLInputElement>('#token-expiry-90')!.checked).toBe(true);
    expect(text('token-expiry-date')).toContain('unless you renew it before.');
    expect(inPanel<HTMLSelectElement>('#token-companies')!.value).toBe('all');
  });

  it('keeps the token of a reader with one company to that company', async () => {
    await start('LOCAL', [ACME]);
    expect(page.find('company-picker')).toBeNull();
    expect(text('owner-notice-before')).toContain('The token works in Acme only');
    const [post] = await create('Laptop', CREATED);
    expect((post.request.body as PersonalAccessTokenCreateRequest).companyIds).toEqual(['c1']);
  });

  it('creates one and shows it once, with who can read what it starts', async () => {
    await start();
    await pick('token-scope-WRITE');
    const [post] = await create('  Laptop ', CREATED);
    // 90 days, all of the reader's companies: the server's defaults; the local user's password.
    expect(post.request.body).toEqual({
      name: 'Laptop',
      scope: 'WRITE',
      expiresAt: null,
      currentPassword: PASSWORD,
    });
    expect(created).toEqual(['t1']);
    expect(text('new-token')).toBe(TOKEN);
    expect(text('token-once')).toContain('not shown again');
    // A personal token sees no consent page: making it tells who can read what it starts.
    expect(text('owner-notice')).toContain(
      'Conversations it starts are personal: agents act with your accounts and your budget. The company’s owners can read them, and you see each time they do.',
    );
    expect([...page.find('owner-notice-companies')!.querySelectorAll('li')].map(words)).toEqual([
      'Acme: Ann Owner and Bob Owner',
      'Globex: Cleo Owner',
    ]);
  });

  it('sends a shorter expiry, and only the companies chosen', async () => {
    await start();
    await pick('token-expiry-7');
    await some();
    await page.click(inPanel('input[data-company=c1]'));
    const [post] = await create('CI', CREATED);
    const body = post.request.body as PersonalAccessTokenCreateRequest;
    expect(body.companyIds).toEqual(['c2']);
    const days = (new Date(body.expiresAt!).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeCloseTo(7, 1);
  });

  it('asks for a company when none is chosen, and for a name, before it asks the server', async () => {
    await start();
    await some();
    await page.click(inPanel('input[data-company=c1]'));
    await page.click(inPanel('input[data-company=c2]'));
    expect(await create('CI')).toEqual([]);
    expect(text('company-picker')).toContain('Choose at least one company.');

    await page.click(inPanel('input[data-company=c1]'));
    expect(await create('   ')).toEqual([]);
    expect(text('new-token-panel')).toContain('Enter a name.');
  });

  it('asks a local user for the password, and places WRONG_PASSWORD on it', async () => {
    await start();
    expect(await create('CI', undefined, '')).toEqual([]);
    expect(text('new-token-panel')).toContain('Enter your current password.');
    await create('CI', new Refuse(400, 'WRONG_PASSWORD'), 'wrong');
    expect(text('new-token-panel')).toContain('The current password is incorrect.');
  });

  it('forgets the token when it closes', async () => {
    await start();
    await create('Laptop', CREATED);
    await page.click(page.find('token-copied'));
    expect(page.fixture.componentInstance.open()).toBe(false);
    expect(document.body.innerHTML).not.toContain(TOKEN);

    page.fixture.componentInstance.open.set(true);
    await page.answer();
    expect(inPanel('#token-name')).not.toBeNull();
    expect(document.body.innerHTML).not.toContain(TOKEN);
  });

  it('shows TOKEN_LIMIT', async () => {
    await start();
    await create('One too many', new Refuse(409, 'TOKEN_LIMIT'));
    expect(text('new-token-panel')).toContain('25 active tokens');
    expect(page.find('new-token')).toBeNull();
  });

  it('sends an identity provider’s user to sign in again, back to the profile', async () => {
    await start('OIDC');
    expect(inPanel('#token-current-password')).toBeNull();
    const [post] = await create('Laptop', new Refuse(403, 'RECENT_SIGN_IN_REQUIRED'), '');
    expect(post.request.body.currentPassword).toBeUndefined();
    expect(text('sign-in-again')).toContain('a sign-in of the last 10 minutes');

    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    await page.click(page.find('sign-in-again-button'), { 'POST /api/auth/logout': null });
    // The login page names /me to the server as a sign-in's `returnTo` (Q44); nothing kept in the tab.
    expect(navigate).toHaveBeenCalledWith('/login?returnUrl=%2Fme');
    expect(sessionStorage.getItem('tinfirm.signInReturn')).toBeNull();
  });
});
