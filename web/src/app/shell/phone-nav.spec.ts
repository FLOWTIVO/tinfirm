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
    // The account menu says which version runs.
    for (const req of http.match('/api/system/info')) req.flush({ version: '0.6.0' });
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

  it('lists every other page under “More”, and closes as one opens', async () => {
    const el = await render(aCurrentUser({ memberships: [aMembership('ADMIN')] }));
    const sheet = await more(el);
    const pages = [...sheet.querySelectorAll('nav')].map((nav) => [
      nav.getAttribute('aria-label'),
      [...nav.querySelectorAll('a')].map((a) => words(a)),
    ]);
    expect(pages).toEqual([
      ['Work', ['Skills', 'Triggers', 'Accounts', 'Setup assistant']],
      [
        'Company',
        [
          'Systems',
          'Service accounts',
          'Model access',
          'Runner hosts',
          'Members',
          'Kill switches',
          'Audit log',
          'Findings',
          'Retention',
          'Settings',
        ],
      ],
    ]);
    expect(sheet.querySelector('app-user-menu')).not.toBeNull();
    // One company: nothing to switch to.
    expect(sheet.querySelector('app-company-switcher')).toBeNull();
    expect(sheet.querySelector('[data-testid=install-app]')).toBeNull();

    sheet.querySelector<HTMLAnchorElement>('a[href="/c/c1/skills"]')!.click();
    await settle();
    expect(TestBed.inject(Router).url).toBe('/c/c1/skills');
    await vi.waitFor(() =>
      expect(
        document.querySelector('[data-testid=more-sheet]')?.getAttribute('data-state'),
      ).not.toBe('open'),
    );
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
