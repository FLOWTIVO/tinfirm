import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Session } from '../../core/session';
import { aMembership, IDS } from '../../testing/fixtures';
import { currentUser, provideTestHttp, settle } from '../../testing/test-helpers';
import { NoCompany } from './no-company';

@Component({ selector: 'app-stub', template: '' })
class Stub {}

describe('NoCompany', () => {
  let fixture: ComponentFixture<NoCompany>;
  let http: HttpTestingController;
  let el: HTMLElement;
  const by = (testId: string) => el.querySelector<HTMLElement>(`[data-testid=${testId}]`);

  async function open(user = currentUser({ memberships: [] })) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'c/:companyId/inbox', component: Stub },
          { path: 'login', component: Stub },
        ]),
        ...provideTestHttp(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(Session).setUser(user);
    fixture = TestBed.createComponent(NoCompany);
    el = fixture.nativeElement;
    await settle();
  }

  async function lookAgain(answer: object) {
    by('look-again')!.click();
    await settle();
    http.expectOne({ method: 'GET', url: '/api/me' }).flush(answer);
    await settle();
  }

  afterEach(() => http.verify());

  it('names the address to be added with, and opens the company once added', async () => {
    await open();
    expect(by('no-company')?.textContent?.trim()).toBe('You are in no company yet');
    expect(by('no-company-email')?.textContent).toBe('me@example.com');

    await lookAgain(currentUser({ memberships: [] }));
    expect(by('no-company-still')?.textContent).toContain('Nobody has added you yet.');

    await lookAgain(currentUser({ memberships: [aMembership()] }));
    expect(TestBed.inject(Router).url).toBe(`/c/${IDS.company}/inbox`);
  });

  it('leads an instance admin to the companies', async () => {
    await open(currentUser({ memberships: [], instanceAdmin: true }));
    expect(el.querySelector('a[href="/admin/companies"]')?.textContent).toContain('All companies');
    expect(by('look-again')).toBeNull();
  });

  it('signs out', async () => {
    await open();
    Array.from(el.querySelectorAll('button'))
      .find((b) => b.textContent?.trim() === 'Sign out')!
      .click();
    await settle();
    http.expectOne({ method: 'POST', url: '/api/auth/logout' }).flush(null);
    await settle();
    expect(TestBed.inject(Router).url).toBe('/login');
  });
});
