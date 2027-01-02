import type { MyAccount } from '../../../api/generated/models';
import { aGrantChoice, aMyAccount, anAccount, aSystemRef, IDS } from '../../../testing/fixtures';
import { myAccountView } from './my-account-view';

type Binding = MyAccount['binding'];

/** Every value of `MyAccount.binding`: a value the API adds and this table lacks breaks the build. */
const EVERY_BINDING: Record<Binding, true> = {
  OWN: true,
  GRANTED: true,
  CHOOSE: true,
  CONNECT: true,
  RECONNECT_YOURS: true,
  RECONNECT_COMPANY: true,
  RECONNECT_OR_GRANT: true,
  UNAVAILABLE: true,
  NOT_NEEDED: true,
};

const DEVS = aGrantChoice({
  grantId: 'grant-devs',
  groupId: 'g-devs',
  groupName: 'Developers',
  credentialName: 'CI bot',
  access: 'WRITE',
});

/** The reader's standing on GitHub as the API answers it, per binding (CONVENTIONS §15.3). */
const ITEMS: Record<Binding, MyAccount> = {
  OWN: aMyAccount(),
  GRANTED: aMyAccount({ account: null, binding: 'GRANTED', grants: [aGrantChoice()] }),
  CHOOSE: aMyAccount({ account: null, binding: 'CHOOSE', grants: [DEVS, aGrantChoice()] }),
  CONNECT: aMyAccount({ account: null, binding: 'CONNECT' }),
  RECONNECT_YOURS: aMyAccount({
    account: anAccount({ status: 'RECONNECT', lastError: 'Bad credentials' }),
    binding: 'RECONNECT_YOURS',
  }),
  RECONNECT_OR_GRANT: aMyAccount({
    account: anAccount({ status: 'RECONNECT' }),
    binding: 'RECONNECT_OR_GRANT',
    grants: [aGrantChoice()],
  }),
  RECONNECT_COMPANY: aMyAccount({
    account: null,
    binding: 'RECONNECT_COMPANY',
    grants: [aGrantChoice()],
  }),
  UNAVAILABLE: aMyAccount({
    system: aSystemRef({ id: IDS.crm, name: 'My CRM', kind: 'MCP', personal: true }),
    account: anAccount({ systemId: IDS.crm, kind: 'TOKEN', login: null }),
    binding: 'UNAVAILABLE',
    oauthAvailable: false,
  }),
  NOT_NEEDED: aMyAccount({
    system: aSystemRef({ id: IDS.crm, name: 'Logs', kind: 'MCP', personal: false }),
    account: null,
    binding: 'NOT_NEEDED',
    oauthAvailable: false,
  }),
};

describe('myAccountView (plan §5: You, Accounts)', () => {
  it('has words for every binding of the contract', () => {
    expect(Object.keys(ITEMS).sort()).toEqual(Object.keys(EVERY_BINDING).sort());
  });

  it.each`
    binding                 | word                    | note                                               | off      | connect      | says
    ${'OWN'}                | ${undefined}            | ${'Your own account, alice-novak'}                 | ${false} | ${'replace'} | ${''}
    ${'GRANTED'}            | ${undefined}            | ${'Through Analysts, read-only'}                   | ${false} | ${'connect'} | ${'Agents act as svc-reader, lent to Analysts, read-only. With your own account they act as you'}
    ${'CHOOSE'}             | ${undefined}            | ${'Asked in each conversation'}                    | ${false} | ${'connect'} | ${'asks which one to act with'}
    ${'CONNECT'}            | ${undefined}            | ${'Not connected. An agent asks when it needs it'} | ${true}  | ${'connect'} | ${'when it first needs GitHub'}
    ${'RECONNECT_YOURS'}    | ${'Sign in again'}      | ${'alice-novak stopped working'}                   | ${false} | ${'again'}   | ${'GitHub refused alice-novak. What acts as you there waits until you sign in again.'}
    ${'RECONNECT_OR_GRANT'} | ${'Sign in again'}      | ${'alice-novak stopped working'}                   | ${false} | ${'again'}   | ${'a conversation offers what your groups lend you'}
    ${'RECONNECT_COMPANY'}  | ${'Waits for an admin'} | ${'Through Analysts'}                              | ${false} | ${'connect'} | ${'an admin must connect it again; they were told'}
    ${'UNAVAILABLE'}        | ${undefined}            | ${'Switched off'}                                  | ${true}  | ${null}      | ${'Personal MCP servers are switched off in this company.'}
    ${'NOT_NEEDED'}         | ${undefined}            | ${'No account needed'}                             | ${true}  | ${null}      | ${''}
  `('$binding reads “$note” and offers $connect', ({ binding, word, says, ...rest }) => {
    const view = myAccountView(ITEMS[binding as Binding]);
    expect(view).toMatchObject({ note: rest.note, off: rest.off, connect: rest.connect });
    expect(view.state?.word).toBe(word);
    if (says) expect(view.says).toContain(says);
    else expect(view.says).toBe('');
  });

  it('is orange only where the reader must act', () => {
    const orange = (Object.keys(ITEMS) as Binding[]).filter(
      (b) => myAccountView(ITEMS[b]).state?.tone === 'human',
    );
    expect(orange.sort()).toEqual(['RECONNECT_OR_GRANT', 'RECONNECT_YOURS']);
  });

  it('asks for a sign-in only where the system takes one', () => {
    const view = myAccountView({ ...ITEMS.RECONNECT_YOURS, oauthAvailable: false });
    expect(view.state?.word).toBe('Connect again');
    expect(view.says).toContain('waits until you connect it again');
  });

  it('lists what groups lend where it matters which, and the broken account’s error', () => {
    expect(myAccountView(ITEMS.CHOOSE).grants).toEqual([
      'Developers: CI bot, read and write',
      'Analysts: svc-reader, read-only',
    ]);
    expect(myAccountView(ITEMS.GRANTED).grants).toEqual([]);
    expect(myAccountView(ITEMS.RECONNECT_YOURS).error).toBe('Bad credentials');
    expect(myAccountView(ITEMS.RECONNECT_OR_GRANT).grants).toEqual([
      'Analysts: svc-reader, read-only',
    ]);
  });

  it('says how an account without a login is connected', () => {
    expect(
      myAccountView(aMyAccount({ account: anAccount({ login: null, kind: 'TOKEN' }) })).note,
    ).toBe('Your own account, with a token');
  });

  it('says that an account on a system that needs none is not used', () => {
    expect(myAccountView({ ...ITEMS.NOT_NEEDED, account: anAccount() }).says).toBe(
      'Logs needs no account: agents call it without one, so yours is not used.',
    );
  });
});
