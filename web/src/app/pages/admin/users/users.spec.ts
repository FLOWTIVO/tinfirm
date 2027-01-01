import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Session } from '../../../core/session';
import { aCurrentUser, aUser } from '../../../testing/fixtures';
import { closePage, openPage, type OpenPage, overlay } from '../../../testing/open-page';
import { type Answer, Refuse } from '../../../testing/serve';
import { submitForm, typeInto } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { Users } from './users';

const USERS = '/api/admin/users';
const ALICE = aUser('Alice Analyst', { instanceAdmin: true });
const BOB = aUser('Bob Builder', { lastLoginAt: null });
const SCIM = aUser('Mia Chen', { authSource: 'SCIM' });
const TOM = aUser('Tom Berg', { active: false });
const PASSWORD = 'correct horse battery staple';

describe('Users', () => {
  let page: OpenPage<Users>;

  const open = async (items: Answer = { items: [ALICE, BOB, SCIM, TOM] }, rem = 24) => {
    page = await openPage(
      Users,
      { [`GET ${USERS}`]: items },
      { rem, user: aCurrentUser({ id: ALICE.id, instanceAdmin: true }) },
    );
  };
  const row = (email: string) => page.find(`user-${email}`)!;
  const show = (email: string) => page.click(row(email).querySelector('button'));
  const panel = () => words(page.find('user-panel'));
  const type = (id: string, value: string) => typeInto(overlay()!.querySelector(`#${id}`), value);
  const turnAdmin = (answer: Answer, user = BOB) =>
    page.click(overlay()!.querySelector<HTMLElement>('#instance-admin'), {
      [`PATCH ${USERS}/${user.id}`]: answer,
      'GET /api/me': aCurrentUser(),
    });

  afterEach(() => closePage(page));

  it('lists everyone with how they sign in and when they last did', async () => {
    await open();
    expect(words(row('alice@acme.test'))).toMatch(/Alice Analyst \(you\).*Password.*Admin/);
    expect(words(row('bob@acme.test'))).toContain('never signed in');
    expect(words(row('mia@acme.test'))).toContain('SCIM');
    expect(words(row('tom@acme.test'))).toContain('Deactivated');
    expect(page.el.textContent).toContain('4 people, 1 instance admin');
  });

  it('finds a person by name or email, and offers everyone when none matches', async () => {
    await open();
    const search = page.find<HTMLInputElement>('user-search')!;
    typeInto(search, 'builder');
    await page.answer();
    expect(page.el.querySelectorAll('[data-testid^=user-][data-testid$=".test"]')).toHaveLength(1);
    typeInto(search, 'nobody');
    await page.answer();
    expect(words(page.find('no-user-matches'))).toContain('No user matches “nobody”');
    await page.click(page.button('Show everyone'));
    expect(row('tom@acme.test')).not.toBeNull();
  });

  it('loads more, and says when the list could not be loaded', async () => {
    await open({ items: [ALICE], nextCursor: 'next' });
    await page.click(page.button('Load more'), { [`GET ${USERS}`]: { items: [BOB] } });
    expect(row('bob@acme.test')).not.toBeNull();
    closePage(page);
    TestBed.resetTestingModule();

    await open(new Refuse(500, 'INTERNAL'));
    expect(page.el.textContent).toContain('Couldn’t load the users');
  });

  it('opens one with what is known of them', async () => {
    await open();
    await show('mia@acme.test');
    expect(panel()).toContain('Signs in Added by SCIM, signs in with its provider');
    // Only who signs in with a password gets one here.
    expect(page.find('set-password')).toBeNull();
  });

  it('makes someone an instance admin', async () => {
    await open();
    await show('bob@acme.test');
    const [patch] = await turnAdmin({ ...BOB, instanceAdmin: true });
    expect(patch.request.body).toEqual({ instanceAdmin: true });
    expect(page.notify.success).toHaveBeenCalledWith('Bob Builder is now an instance admin');
    expect(words(row('bob@acme.test'))).toContain('Admin');
  });

  it('keeps the last instance admin, and says why', async () => {
    await open();
    await show('alice@acme.test');
    await turnAdmin(new Refuse(409, 'LAST_INSTANCE_ADMIN'), ALICE);
    expect(panel()).toContain('Make another user an instance admin first.');
    expect(overlay()!.querySelector('#instance-admin')!.getAttribute('aria-checked')).toBe('true');
  });

  it('leaves these pages when the reader stops being an admin themselves', async () => {
    await open();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await show('alice@acme.test');
    expect(words(page.find('not-yourself'))).toContain('This is you.');
    expect(page.find('deactivate')).toBeNull();
    await turnAdmin({ ...ALICE, instanceAdmin: false }, ALICE);
    expect(navigate).toHaveBeenCalledWith(['/']);
    expect(TestBed.inject(Session).user()!.instanceAdmin).toBe(false);
  });

  it('deactivates someone after a question, and lets them in again', async () => {
    await open();
    await show('bob@acme.test');
    expect(await page.click(page.find('deactivate'))).toEqual([]);
    expect(overlay()!.textContent).toContain('Deactivate Bob Builder?');
    const [off] = await page.click(page.find('confirm-deactivate'), {
      [`PATCH ${USERS}/${BOB.id}`]: { ...BOB, active: false },
    });
    expect(off.request.body).toEqual({ active: false });
    expect(page.notify.success).toHaveBeenCalledWith(
      'Bob Builder deactivated',
      'Their sessions have ended.',
    );
    expect(words(row('bob@acme.test'))).toContain('Deactivated');

    await show('bob@acme.test');
    const [on] = await page.click(page.find('activate'), {
      [`PATCH ${USERS}/${BOB.id}`]: BOB,
    });
    expect(on.request.body).toEqual({ active: true });
    expect(words(row('bob@acme.test'))).not.toContain('Deactivated');
  });

  it('sets a new password in a panel of its own', async () => {
    await open();
    await show('bob@acme.test');
    await page.click(page.find('set-password'));
    expect(words(page.find('user-password-panel'))).toContain('New password for Bob Builder');
    type('set-password', PASSWORD);
    type('set-password-confirm', `${PASSWORD}!`);
    submitForm(overlay()!.querySelector('#user-password-form'));
    expect(await page.answer()).toEqual([]);
    expect(words(page.find('user-password-panel'))).toContain('The passwords don’t match.');

    type('set-password-confirm', PASSWORD);
    submitForm(overlay()!.querySelector('#user-password-form'));
    const [put] = await page.answer({ [`PUT ${USERS}/${BOB.id}/password`]: null });
    expect(put.request.body).toEqual({ newPassword: PASSWORD });
    expect(page.notify.success).toHaveBeenCalledWith('Password set for Bob Builder');
    expect(page.find('user-password-panel')).toBeNull();
  });

  describe('a new user', () => {
    const fill = () => {
      type('user-email', 'nina@acme.test');
      type('user-name', 'Nina New');
      type('user-password', PASSWORD);
    };
    const create = (answer?: Answer) => {
      submitForm(overlay()!.querySelector('#new-user-form'));
      return page.answer(
        answer === undefined
          ? {}
          : { [`POST ${USERS}`]: answer, [`GET ${USERS}`]: { items: [ALICE, aUser('Nina New')] } },
      );
    };

    it('is created, and appears in the list', async () => {
      await open();
      await page.click(page.find('new-user'));
      fill();
      await page.click(overlay()!.querySelector<HTMLElement>('#user-admin'));
      const [post] = await create(aUser('Nina New'));
      expect(post.request.body).toEqual({
        email: 'nina@acme.test',
        displayName: 'Nina New',
        password: PASSWORD,
        instanceAdmin: true,
      });
      expect(page.notify.success).toHaveBeenCalledWith(
        'Nina New created',
        'Give them the password yourself.',
      );
      expect(page.find('new-user-panel')).toBeNull();
      expect(row('nina@acme.test')).not.toBeNull();
    });

    it('needs every field, and an email that no other user has', async () => {
      await open();
      await page.click(page.find('new-user'));
      expect(await create()).toEqual([]);
      expect(words(page.find('new-user-panel'))).toContain('Enter an email.');
      fill();
      await create(new Refuse(409, 'DUPLICATE_EMAIL'));
      expect(words(page.find('new-user-panel'))).toMatch(/already|exists/);
      expect(page.notify.success).not.toHaveBeenCalled();
    });
  });
});
