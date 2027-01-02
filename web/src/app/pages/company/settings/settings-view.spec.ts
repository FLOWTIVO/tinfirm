import type {
  AiAppPolicy,
  AssistantSettings,
  CompanySignIn,
  NotificationSettings,
  RetentionSettings,
} from '../../../api/generated/models';
import { aCommunityLicence, aLicence, anOidcProvider } from '../../../testing/fixtures';
import {
  aiAppsStanding,
  assistantStanding,
  dollars,
  licenceStanding,
  membersStanding,
  memoryStanding,
  needsEdition,
  notificationsStanding,
  periodWords,
  retentionStanding,
  reviewsStanding,
  secretsStanding,
  signInStanding,
  type Standing,
} from './settings-view';

/** The standing as the list shows it: "[warn] Ends soon, Pro, 12 of 20 seats". */
const line = ({ state, text }: Standing) =>
  state ? `[${state.tone}] ${state.text}, ${text}` : text;

describe('how each section of the settings stands', () => {
  it.each([
    ['ACTIVE', 'Pro, 12 of 20 seats'],
    ['EXPIRING', '[warn] Ends soon, Pro, 12 of 20 seats'],
    ['GRACE', '[warn] Ended, Pro, 12 of 20 seats'],
    ['EXPIRED', '[fail] Run out, Pro, 12 of 20 seats'],
  ] as const)('the licence that is %s', (state, text) => {
    expect(line(licenceStanding({ ...aLicence(), state }))).toBe(text);
  });

  it('the licence of Community, which has no seats to fill', () => {
    expect(line(licenceStanding(aCommunityLicence()))).toBe('Community, 12 seats');
    expect(needsEdition('SAML')).toBe('Needs Enterprise');
  });

  it('who lets people in, and whether someone adds and removes them', () => {
    const signIn: CompanySignIn = {
      providers: [anOidcProvider({ name: 'Entra ID' }), anOidcProvider({ name: 'Okta' })],
      samlServed: true,
    };
    const none: CompanySignIn = { providers: [], samlServed: false };
    const scim = {
      enabled: true,
      licensed: true,
      baseUrl: 'https://x/scim/v2',
      defaultRole: 'MEMBER',
      roleSource: 'APP',
    } as const;
    expect(line(signInStanding(signIn, scim))).toBe('Entra ID and Okta, and SCIM');
    expect(line(signInStanding(signIn, { ...scim, licensed: false }))).toBe('Entra ID and Okta');
    expect(line(signInStanding(none, scim))).toBe('SCIM');
    expect(line(signInStanding(none, undefined))).toBe('No identity provider');
  });

  it.each([
    [true, true, 'MCP servers, and plans for triggers'],
    [true, false, 'Their own MCP servers'],
    [false, true, 'Their own plans for triggers'],
    [false, false, 'Nothing of their own'],
  ])('what members may use: servers %s, plans %s', (servers, plans, text) => {
    expect(line(membersStanding(servers, plans))).toBe(text);
  });

  it('access reviews, orange while someone must review', () => {
    expect(line(reviewsStanding(90, 0))).toBe('Every 90 days');
    expect(line(reviewsStanding(90, 2))).toBe('[human] 2 overdue, every 90 days');
  });

  it('the Setup assistant', () => {
    const of = (enabled: boolean, dailyCapUsd: number) =>
      line(assistantStanding({ enabled, dailyCapUsd } as AssistantSettings));
    expect(of(false, 2)).toBe('Off');
    expect(of(true, 0)).toBe('Offered to nobody, the cap is $0');
    expect(of(true, 2.5)).toBe('Offered, $2.50 a day each');
    expect(dollars(5)).toBe('$5');
  });

  it('the memory’s model, and when it may not be used', () => {
    expect(line(memoryStanding({ compactionModelAllowed: false }))).toBe(
      'Only duplicates are removed',
    );
    const compactionModel = 'claude-haiku-4-5';
    expect(line(memoryStanding({ compactionModel, compactionModelAllowed: true }))).toBe(
      'Tidied by claude-haiku-4-5',
    );
    expect(line(memoryStanding({ compactionModel, compactionModelAllowed: false }))).toBe(
      '[warn] Model not allowed, only duplicates are removed',
    );
  });

  it('the channels that carry notifications', () => {
    const off: NotificationSettings = {
      agents: 0,
      email: { configured: true, enabled: false, members: 0 },
      push: { enabled: false, members: 0 },
      slack: { chats: [], enabled: false, members: 0 },
      teams: { chats: [], enabled: false, members: 0 },
      telegram: { connected: false, members: 0 },
    };
    expect(line(notificationsStanding(off))).toBe('Only the inbox');
    expect(
      line(
        notificationsStanding({
          ...off,
          email: { ...off.email, enabled: true },
          push: { ...off.push, enabled: true },
          telegram: { connected: true, botUsername: 'acme_bot', members: 2 },
        }),
      ),
    ).toBe('Email, push and Telegram');
    expect(
      line(
        notificationsStanding({
          ...off,
          slack: { ...off.slack, enabled: true },
          teams: { ...off.teams, enabled: true },
        }),
      ),
    ).toBe('Slack and Teams');
  });

  it('which AI apps see confidential conversations', () => {
    const of = (shown: AiAppPolicy['shown'], chosen: string[], restrictedToo = false) =>
      line(
        aiAppsStanding({
          shown,
          restrictedToo,
          apps: [
            { clientId: 'other', name: 'Other', chosen: false },
            ...chosen.map((name) => ({ clientId: name, name, chosen: true })),
          ],
          version: 1,
        }),
      );
    expect(of('NONE', [])).toBe('No app sees confidential ones');
    expect(of('CHOSEN', ['Claude'])).toBe('Claude sees confidential ones');
    expect(of('CHOSEN', ['Claude', 'ChatGPT'])).toBe('2 see confidential ones');
    expect(of('ALL_BUT_CHOSEN', [], true)).toBe('Every app sees confidential and restricted ones');
    expect(of('ALL_BUT_CHOSEN', ['Claude'])).toBe('All but 1 see confidential ones');
  });

  it('the secrets, as far as they were read', () => {
    expect(line(secretsStanding(0, false))).toBe('None yet');
    expect(line(secretsStanding(1, false))).toBe('1 secret');
    expect(line(secretsStanding(100, true))).toBe('More than 100 secrets');
  });

  it('how long conversations are kept', () => {
    expect([null, 30, 365, 730].map(periodWords)).toEqual([
      'for good',
      '30 days',
      'a year',
      '2 years',
    ]);
    expect(line(retentionStanding({ mode: 'KEEP_EVERYTHING' } as RetentionSettings))).toBe(
      'Everything is kept',
    );
  });
});
