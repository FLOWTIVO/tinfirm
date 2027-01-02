import { aChatAccount } from '../../../testing/fixtures';
import { chatLinkView } from './chat-link-view';

const TEAMS = { ...aChatAccount().system, kind: 'TEAMS' as const, name: 'Acme Teams' };
const LINK = aChatAccount().account!;
const SIGNED_IN = { ...LINK, kind: 'OAUTH' as const };

describe('chatLinkView', () => {
  it.each`
    case                              | item                                                                                             | word                     | tone       | signIn     | says
    ${'linked'}                       | ${aChatAccount()}                                                                                | ${'Linked'}              | ${'good'}  | ${null}    | ${''}
    ${'linked, broken'}               | ${aChatAccount(true, { account: { ...LINK, status: 'RECONNECT' } })}                             | ${'Linked, not working'} | ${'warn'}  | ${null}    | ${''}
    ${'not linked'}                   | ${aChatAccount(false)}                                                                           | ${'Not linked'}          | ${'muted'} | ${null}    | ${'Send the Tinfirm bot a direct message in Slack: it answers with a link that you confirm here, once.'}
    ${'Teams, not linked'}            | ${aChatAccount(false, { system: TEAMS })}                                                        | ${'Not linked'}          | ${'muted'} | ${null}    | ${'Send the Tinfirm bot a direct message in Teams: it answers with a link that you confirm here, once.'}
    ${'not linked, the app set'}      | ${aChatAccount(false, { oauthAvailable: true })}                                                 | ${'Not linked'}          | ${'muted'} | ${'link'}  | ${'Sign in to Slack, or send the Tinfirm bot a direct message in Slack: it answers with a link that you confirm here, once.'}
    ${'linked, the app set'}          | ${aChatAccount(true, { oauthAvailable: true })}                                                  | ${'Linked'}              | ${'good'}  | ${'read'}  | ${'Sign in to Slack too, and agents can read its channels as you.'}
    ${'signed in'}                    | ${aChatAccount(true, { oauthAvailable: true, account: SIGNED_IN })}                              | ${'Signed in'}           | ${'good'}  | ${null}    | ${''}
    ${'sign-in refused'}              | ${aChatAccount(true, { oauthAvailable: true, account: { ...SIGNED_IN, status: 'RECONNECT' } })}  | ${'Sign in again'}       | ${'human'} | ${'again'} | ${'Slack refused your sign-in, so agents no longer read channels as you.'}
    ${'sign-in refused, the app off'} | ${aChatAccount(true, { oauthAvailable: false, account: { ...SIGNED_IN, status: 'RECONNECT' } })} | ${'Sign in again'}       | ${'human'} | ${null}    | ${'Slack refused your sign-in, so agents no longer read channels as you.'}
  `('reads $case', ({ item, word, tone, signIn, says }) => {
    expect(chatLinkView(item)).toEqual({ linked: !!item.account, word, tone, signIn, says });
  });
});
