import { HttpTestingController } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { CurrentUser } from '../api/generated/models';
import { InstallApp, type InstallWay } from '../core/install-app';
import { Session } from '../core/session';
import { aCompany, aCurrentUser, aMembership, anInbox } from '../testing/fixtures';
import { provideTestHttp, settle } from '../testing/test-helpers';
import { words } from '../testing/words';
import { PhoneNav } from './phone-nav';

@Component({ template: '' })
class Blank {}

describe('PhoneNav', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<PhoneNav>;
  const way = signal<InstallWay>(null);
  const install = vi.fn();

  async function render(user: CurrentUser): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      imports: [PhoneNav],
      providers: [
        provideRouter([{ path: 'c/:companyId', children: [{ path: '**', component: Blank }] }]),
        ...provideTestHttp(),
        { provide: InstallApp, useValue: { way, install } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(Session).setUser(user);
    await TestBed.inject(Router).navigateByUrl('/c/c1/conversations');
    fixture = TestBed.createComponent(PhoneNav);
    await settle();
    for (const req of http.match('/api/companies/c1')) {
      req.flush(aCompany({ myRole: user.memberships[0]?.role }));
    }
    for (const req of http.match('/api/companies/c1/inbox')) req.flush(anInbox());
    await settle();
    return fixture.nativeElement as HTMLElement;
  }

  const bar = (el: HTMLElement) => [...el.querySelectorAll('[data-testid=phone-tabs] > *')];
  async function more(el: HTMLElement): Promise<HTMLElement> {
    el.querySelector<HTMLButtonElement>('[data-testid=tab-more]')!.click();
    await settle();
    return document.querySelector<HTMLElement>('[data-testid=more-sheet]')!;
  }

  afterEach(() => {
    way.set(null);
    http.verify();
  });

  it('has the daily pages and a new conversation in the bar, with what needs the reader', async () => {
    const el = await render(aCurrentUser());
    expect(bar(el).map((item) => item.getAttribute('aria-label') ?? words(item))).toEqual([
      '2 Inbox, 2 need you',
      'Conversations',
      'New conversation',
      'Agents',
      'More',
    ]);
    expect(el.querySelector('[data-testid=tab-new]')?.getAttribute('href')).toBe(
      '/c/c1/conversations/new',
    );
    expect(el.querySelector('[aria-current=page]')?.getAttribute('data-nav')).toBe('conversations');
  });

  it('starts no conversation for a Viewer (ADR-0077)', async () => {
    const el = await render(aCurrentUser({ memberships: [aMembership('VIEWER')] }));
    expect(el.querySelector('[data-testid=tab-new]')).toBeNull();
    expect(el.querySelector('[data-nav=agents]')).not.toBeNull();
  });

  it.each([
    ['MEMBER', 'Accounts, notifications, profile', '/c/c1/accounts'],
    ['VIEWER', 'Notifications, profile', '/c/c1/notifications'],
  ] as const)('names only the pages a %s has under their name', async (role, note, href) => {
    const sheet = await more(await render(aCurrentUser({ memberships: [aMembership(role)] })));
    const you = sheet.querySelector<HTMLElement>('[data-testid=more-you]')!;
    expect(words(you)).toContain(note);
    expect(you.getAttribute('href')).toBe(href);
  });

  it('lists every other place under “More”, and closes as one opens', async () => {
    const el = await render(aCurrentUser({ memberships: [aMembership('ADMIN')] }));
    const sheet = await more(el);
    const places = [...sheet.querySelectorAll('nav')].map((nav) => [
      nav.getAttribute('aria-label'),
      [...nav.querySelectorAll('a')].map((a) => a.getAttribute('data-nav')),
    ]);
    expect(places).toEqual([
      ['Work', ['triggers']],
      ['Company', ['systems', 'models', 'people', 'security', 'settings']],
    ]);
    expect(words(sheet.querySelector('[data-nav=security]')!)).toBe(
      'Security Findings, audit log, kill switches',
    );
    expect(sheet.querySelector('[data-testid=more-you]')?.getAttribute('href')).toBe(
      '/c/c1/accounts',
    );
    // One company: nothing to switch to.
    expect(sheet.querySelector('[data-testid=more-company]')).toBeNull();
    expect(sheet.querySelector('[data-testid=install-app]')).toBeNull();

    sheet.querySelector<HTMLAnchorElement>('a[href="/c/c1/triggers"]')!.click();
    await settle();
    expect(TestBed.inject(Router).url).toBe('/c/c1/triggers');
    await vi.waitFor(() =>
      expect(
        document.querySelector('[data-testid=more-sheet]')?.getAttribute('data-state'),
      ).not.toBe('open'),
    );
  });

  it('opens the instance at the list of its pages, which has no tabs on a phone', async () => {
    const sheet = await more(await render(aCurrentUser({ instanceAdmin: true })));
    expect(sheet.querySelector('[data-nav=instance]')?.getAttribute('href')).toBe('/admin');
  });

  it('goes to the same place of another company, or to the inbox where the reader has none', async () => {
    const member = aMembership('MEMBER', { companyId: 'c2', companyName: 'Northwind' });
    const el = await render(aCurrentUser({ memberships: [aMembership('ADMIN'), member] }));
    const router = TestBed.inject(Router);
    const change = async () => {
      const sheet = await more(el);
      sheet.querySelector<HTMLButtonElement>('[data-testid=more-company]')!.click();
      await settle();
      const companies = document.querySelector<HTMLElement>('[data-testid=companies-sheet]')!;
      expect([...companies.querySelectorAll('li')].map((li) => words(li))).toEqual([
        'A Acme Admin',
        'N Northwind Member',
      ]);
      companies.querySelectorAll('button')[1].click();
      await settle();
    };
    await change();
    expect(router.url).toBe('/c/c2/conversations');
    http.match(() => true);

    await router.navigateByUrl('/c/c1/findings');
    await settle();
    http.match(() => true);
    expect(el.querySelector('[data-testid=tab-more]')?.classList).toContain('text-primary');
    await change();
    expect(router.url).toBe('/c/c2/inbox');
    http.match(() => true);
  });

  it('installs the app with a button, or says how on an iPhone', async () => {
    way.set('button');
    const sheet = await more(await render(aCurrentUser()));
    const card = () => sheet.querySelector<HTMLElement>('[data-testid=install-app]')!;
    expect(words(card())).toBe('Install Tinfirm Its own icon, and a full screen Install');
    card().querySelector('button')!.click();
    expect(install).toHaveBeenCalledOnce();

    way.set('share');
    await settle();
    expect(card().querySelector('button')).toBeNull();
    expect(words(card())).toContain('Choose Add to Home Screen.');
  });
});
