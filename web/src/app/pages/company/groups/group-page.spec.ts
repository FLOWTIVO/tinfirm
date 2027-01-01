import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Group } from '../../../api/generated/models';
import { aGrant, aGroupUsage, aMember, AT } from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  provideTestHttp,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { MembersData } from '../members/members-data';
import { GroupPage } from './group-page';
import { GroupUsages } from './group-usage';

const API = '/api/companies/c1';
const GROUP = `${API}/groups/g1`;
const ANA = { userId: 'u-ana', displayName: 'Ana Novak', email: 'ana@example.com' };
const BOB = { userId: 'u-bob', displayName: 'Bob Brown', email: 'bob@example.com' };
const CID = { userId: 'u-cid', displayName: 'Cid Clark', email: 'cid@example.com' };
const DAN = { userId: 'u-dan', displayName: 'Dan Dorn', email: 'dan@example.com' };

const withPeople = (...members: Group['members']): Group => ({
  id: 'g1',
  name: 'Release managers',
  description: 'Ship and decide releases.',
  members,
  createdAt: AT.start,
  updatedAt: AT.start,
});

describe('GroupPage', () => {
  let fixture: ComponentFixture<GroupPage>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  let navigate: ReturnType<typeof vi.spyOn>;
  let routes: Record<string, Answer>;

  async function open(extra: Record<string, Answer> = {}) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    routes = {
      [`GET ${GROUP}`]: withPeople(ANA, BOB),
      [`GET ${GROUP}/usage`]: aGroupUsage(),
      [`GET ${API}/groups`]: { items: [] },
      [`GET ${API}/departures`]: { items: [] },
      // Bob is past the members read so far: his email stands in his role's place.
      [`GET ${API}/members`]: { items: [ANA, CID, DAN].map((person) => aMember(person)) },
      ...extra,
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        notifier.provider,
        MembersData,
        GroupUsages,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(GroupPage);
    fixture.componentRef.setInput('groupId', 'g1');
    el = fixture.nativeElement;
    await answer();
  }

  const answer = async (extra: Record<string, Answer> = {}): Promise<TestRequest[]> => {
    const sent = await serve(http, { ...routes, ...extra });
    await fixture.whenStable();
    return sent;
  };
  const overlay = () => document.querySelector<HTMLElement>('.cdk-overlay-container')!;
  const by = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
  const click = async (testId: string, extra: Record<string, Answer> = {}) => {
    by(testId).click();
    return answer(extra);
  };
  const act = async (id: 'edit' | 'delete') => {
    await click('group-actions');
    await click(id);
  };
  const people = () => Array.from(el.querySelectorAll('[data-person]'), (li) => words(li));
  const pick = async (...emails: string[]) => {
    for (const email of emails) {
      by('people').querySelector<HTMLElement>(`[data-person="${email}"] input`)!.click();
    }
    await answer();
  };

  afterEach(() => {
    http.verify();
    document.querySelector('.cdk-overlay-container')?.replaceChildren();
    fixture.destroy();
  });

  it('shows its people, and what they may use by it on the other tab', async () => {
    await open({
      [`GET ${GROUP}/usage`]: aGroupUsage({
        agents: [{ id: 'a-1', name: 'Business analyst' }],
        grants: [aGrant()],
      }),
    });
    expect(people()).toEqual(['AN Ana Novak Member', 'BB Bob Brown bob@example.com']);
    const tabs = Array.from(el.querySelectorAll<HTMLElement>('[role=tab]'));
    expect(tabs.map((tab) => words(tab))).toEqual(['People 2', 'May use 3']);
    tabs[1].click();
    await answer();
    expect(words(el)).toContain('Business analyst');
    expect(words(el)).toContain('GitHub, svc-reader');
    expect(words(el)).toContain('Service accounts');
  });

  it('says when it is empty and shares nothing', async () => {
    await open({
      [`GET ${GROUP}`]: withPeople(),
      [`GET ${GROUP}/usage`]: { agents: [], grants: [], serviceIdentities: [] },
    });
    expect(words(by('nobody'))).toContain('Nobody yet');
    el.querySelectorAll<HTMLElement>('[role=tab]')[1].click();
    await answer();
    expect(words(by('shares-nothing'))).toContain('It may use nothing yet');
  });

  it('says when the group is gone', async () => {
    await open({ [`GET ${GROUP}`]: new Refuse(404, 'NOT_FOUND') });
    expect(words(el)).toContain('This group does not exist any more.');
  });

  it('adds the people picked one at a time, so that another admin’s change stays', async () => {
    await open();
    await click('add-people');
    // Who is in it is not offered again.
    expect(words(by('people'))).not.toContain('Ana Novak');
    await pick(CID.email, DAN.email);
    expect(words(by('confirm-add-people'))).toBe('Add 2 people');
    const sent = await click('confirm-add-people', {
      [`PUT ${GROUP}/members/u-cid`]: withPeople(ANA, CID),
      [`PUT ${GROUP}/members/u-dan`]: withPeople(ANA, CID, DAN),
    });
    expect(sent.map((req) => req.request.url)).toEqual([
      `${GROUP}/members/u-cid`,
      `${GROUP}/members/u-dan`,
    ]);
    expect(notify.success).toHaveBeenCalledWith('2 people added to Release managers');
    expect(people()).toHaveLength(3);
  });

  it('keeps who was added when the next one is refused, and leaves that one picked', async () => {
    await open();
    await click('add-people');
    await pick(CID.email, DAN.email);
    await click('confirm-add-people', {
      [`PUT ${GROUP}/members/u-cid`]: withPeople(ANA, BOB, CID),
      [`PUT ${GROUP}/members/u-dan`]: new Refuse(403, 'FORBIDDEN'),
    });
    expect(words(by('add-people-panel'))).toContain('Only owners and admins can change groups.');
    expect(words(by('confirm-add-people'))).toBe('Add 1 person');
    expect(people()).toHaveLength(3);
    expect(notify.success).not.toHaveBeenCalled();
  });

  it('takes a person out', async () => {
    await open();
    el.querySelector<HTMLElement>('[aria-label="Take Bob Brown out"]')!.click();
    await answer({ [`DELETE ${GROUP}/members/u-bob`]: withPeople(ANA) });
    expect(people()).toEqual(['AN Ana Novak Member']);
    expect(notify.success).toHaveBeenCalledWith('Bob Brown is out of Release managers');
  });

  it('keeps a person who could not be taken out', async () => {
    await open();
    el.querySelector<HTMLElement>('[aria-label="Take Bob Brown out"]')!.click();
    await answer({ [`DELETE ${GROUP}/members/u-bob`]: new Refuse(403, 'FORBIDDEN') });
    expect(people()).toHaveLength(2);
    expect(notify.error).toHaveBeenCalledWith(
      "Couldn't take Bob Brown out",
      expect.anything(),
      expect.anything(),
    );
  });

  it('renames it with the people it has now, not as they were read', async () => {
    await open();
    await act('edit');
    expect(overlay().querySelector('app-people-picker')).toBeNull();
    typeInto(overlay().querySelector('#group-name'), 'Releases');
    submitForm(overlay().querySelector('form'));
    const sent = await answer({
      [`GET ${GROUP}`]: withPeople(ANA, CID),
      [`PUT ${GROUP}`]: { ...withPeople(ANA, CID), name: 'Releases' },
    });
    expect(sent.at(-1)!.request.body).toEqual({
      name: 'Releases',
      description: 'Ship and decide releases.',
      memberIds: ['u-ana', 'u-cid'],
    });
    expect(notify.success).toHaveBeenCalledWith('Releases saved', undefined);
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Releases');
    expect(people()).toHaveLength(2);
  });

  it('deletes it once confirmed, and says why when it is refused', async () => {
    await open();
    await act('delete');
    expect(words(overlay())).toContain('Delete Release managers?');
    await click('confirm-delete-group', { [`DELETE ${GROUP}`]: new Refuse(403, 'FORBIDDEN') });
    expect(words(by('delete-error'))).toContain('Only owners and admins can change groups.');
    await click('confirm-delete-group', { [`DELETE ${GROUP}`]: null });
    expect(notify.success).toHaveBeenCalledWith('Release managers deleted');
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'groups']);
  });
});
