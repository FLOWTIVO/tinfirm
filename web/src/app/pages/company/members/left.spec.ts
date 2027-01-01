import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { DepartureSummary } from '../../../api/generated/models';
import { aDeparture, AT } from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import { fakeCurrentCompany, provideTestHttp } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { Left } from './left';

const API = '/api/companies/c1';

const gone = (name: string): DepartureSummary => ({
  principalId: `p-${name}`,
  userId: `u-${name}`,
  name,
  leftAt: AT.start,
});
const listOf = (name: string) => `GET ${API}/principals/p-${name}/departure`;

describe('Left', () => {
  async function open(departures: Answer, extra: Record<string, Answer> = {}) {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), ...provideTestHttp(), fakeCurrentCompany('ADMIN').provider],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Left);
    await serve(http, {
      [`GET ${API}/members`]: { items: [] },
      [`GET ${API}/groups`]: { items: [] },
      [`GET ${API}/departures`]: departures,
      ...extra,
    });
    await fixture.whenStable();
    http.verify();
    return fixture.nativeElement as HTMLElement;
  }

  const rows = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('[data-testid=left-list] a')).map((a) => [
      a.getAttribute('href'),
      words(a.querySelector('app-state')),
    ]);

  it('says of each who left how much needs someone', async () => {
    const el = await open(
      { items: [gone('Dora'), gone('Eve'), gone('Tom')] },
      {
        [listOf('Dora')]: aDeparture(),
        [listOf('Eve')]: aDeparture({ triggers: [], connectedCredentials: [] }),
        // What cannot be counted still needs a look.
        [listOf('Tom')]: new Refuse(500, 'INTERNAL'),
      },
    );
    expect(rows(el)).toEqual([
      ['/c/c1/left/p-Dora', '2 things need someone'],
      ['/c/c1/left/p-Eve', 'Ready to close'],
      ['/c/c1/left/p-Tom', 'What they left needs someone'],
    ]);
  });

  it('says when nothing waits, and when it could not be read', async () => {
    const el = await open({ items: [] });
    expect(words(el.querySelector('[data-testid=nobody-left]'))).toContain('Nothing waits');
    TestBed.resetTestingModule();
    expect(words(await open(new Refuse(500, 'INTERNAL')))).toContain('Couldn’t load who left');
  });
});
