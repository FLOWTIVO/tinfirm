import { Component } from '@angular/core';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Licence, Role } from '../../../api/generated/models';
import { aCommunityLicence, aLicence, anOidcProvider } from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeLicence,
  fakeScreen,
  provideTestHttp,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { SettingsHome } from './settings-home';

@Component({ selector: 'app-section-stub', template: '<p data-testid="section">section</p>' })
class SectionStub {}

const C = '/api/companies/c1';
const ROUTES: Record<string, Answer> = {
  [`GET ${C}/sign-in`]: { providers: [anOidcProvider()], samlServed: true },
  [`GET ${C}/scim`]: { enabled: false, licensed: true },
  [`GET ${C}/system-settings`]: { personalMcpServers: true },
  [`GET ${C}/settings`]: { triggerSubscriptions: false, version: 1 },
  [`GET ${C}/access-review-settings`]: { intervalDays: 90 },
  [`GET ${C}/access-reviews`]: { items: [], total: 1 },
  [`GET ${C}/assistant`]: { enabled: true, dailyCapUsd: 2 },
  [`GET ${C}/memory-settings`]: {
    compactionModel: 'claude-haiku-4-5',
    compactionModelAllowed: true,
  },
  [`GET ${C}/notifications/settings`]: {
    agents: 2,
    email: { configured: true, enabled: true, members: 3 },
    push: { enabled: false, members: 0 },
    slack: { chats: [], enabled: false, members: 0 },
    teams: { chats: [], enabled: false, members: 0 },
    telegram: { connected: true, botUsername: 'acme_bot', members: 1 },
  },
  [`GET ${C}/ai-apps/policy`]: { shown: 'NONE', restrictedToo: false, apps: [], version: 0 },
  [`GET ${C}/secrets`]: {
    items: [
      { id: '1', name: 'A' },
      { id: '2', name: 'B' },
    ],
  },
  [`GET ${C}/retention`]: { mode: 'KEEP_EVERYTHING' },
};

describe('SettingsHome', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  async function open(
    options: { role?: Role; rem?: number; url?: string; licence?: Licence } = {},
    routes = ROUTES,
  ) {
    fakeScreen(options.rem ?? 24);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'c/:companyId/settings',
            component: SettingsHome,
            children: ['general', 'memory', 'sign-in', 'sign-in/scim', 'mail'].map((path) => ({
              path,
              component: SectionStub,
            })),
          },
        ]),
        ...provideTestHttp(),
        fakeCurrentCompany(options.role ?? 'OWNER').provider,
        fakeLicence(options.licence ?? aLicence()).provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create(options.url ?? '/c/c1/settings');
    return serve(http, routes);
  }

  const el = () => harness.routeNativeElement!;
  const links = () => [
    ...el().querySelectorAll<HTMLAnchorElement>('[data-testid=settings-sections] a'),
  ];
  const standing = (id: string) =>
    words(el().querySelector(`[data-section="${id}"] [data-testid=section-standing]`))?.replace(
      '\u200b',
      '',
    );

  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
  });

  it('lists every section under four headings, each with how it stands', async () => {
    await open();
    expect([...el().querySelectorAll('nav h2')].map(words)).toEqual([
      'Company',
      'Agents',
      'Outside Tinfirm',
      'Data',
    ]);
    expect(links().map((a) => a.getAttribute('href'))).toEqual(
      [
        ...['general', 'licence', 'sign-in'],
        ...['members', 'access-reviews', 'assistant', 'memory', 'notifications'],
        ...['limits', 'ai-apps', 'mail'],
        ...['secrets', 'retention'],
      ].map((id) => `/c/c1/settings/${id}`),
    );
    expect(
      Object.fromEntries(
        links()
          .map((a) => a.dataset['section']!)
          .map((id) => [id, standing(id)]),
      ),
    ).toEqual({
      general: 'Acme',
      licence: 'Pro, 12 of 20 seats',
      'sign-in': 'Acme SSO',
      members: 'Their own MCP servers',
      'access-reviews': '1 overdue, every 90 days',
      assistant: 'Offered, $2 a day each',
      memory: 'Tidied by claude-haiku-4-5',
      notifications: 'Email and Telegram',
      limits: 'How much may arrive',
      'ai-apps': 'No app sees confidential ones',
      mail: 'Outlook and Gmail',
      secrets: '2 secrets',
      retention: 'Everything is kept',
    });
  });

  it('says what the licence does not hold, and what could not be read', async () => {
    await open(
      { licence: aCommunityLicence() },
      { ...ROUTES, [`GET ${C}/retention`]: new Refuse(500, 'INTERNAL') },
    );
    expect(standing('mail')).toBe('Needs Pro');
    expect(standing('retention')).toBe('Couldn’t read this');
  });

  it('on a phone, opens no section and marks none', async () => {
    await open();
    expect(el().querySelector('[data-testid=section]')).toBeNull();
    expect(links().filter((a) => a.ariaCurrent)).toEqual([]);
  });

  it('on a phone, reads for one section alone when its address is opened', async () => {
    const asked = await open({ url: '/c/c1/settings/memory' });
    expect(asked.map((req) => req.request.url)).toEqual([`${C}/memory-settings`]);

    // The way back shows the list, which then reads the rest.
    await harness.navigateByUrl('/c/c1/settings');
    const rest = await serve(http, ROUTES);
    expect(rest.map((req) => req.request.url)).not.toContain(`${C}/memory-settings`);
    expect(standing('memory')).toBe('Tidied by claude-haiku-4-5');
    expect(standing('general')).toBe('Acme');
  });

  it('on a computer, opens the first section beside the list, and marks the open one', async () => {
    await open({ rem: 90 });
    const marked = () => links().find((a) => a.ariaCurrent === 'page')?.dataset['section'];
    expect(el().querySelector('[data-testid=section]')).not.toBeNull();
    expect(marked()).toBe('general');

    await harness.navigateByUrl('/c/c1/settings/sign-in/scim');
    await serve(http, { ...ROUTES, [`GET ${C}/scim/tokens`]: { items: [] } });
    expect(marked()).toBe('sign-in');
  });
});
