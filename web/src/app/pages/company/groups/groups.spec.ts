import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Group, GroupSummary } from '../../../api/generated/models';
import { aGroupUsage, aMember, AT, IDS } from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  provideTestHttp,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { Groups } from './groups';

const API = '/api/companies/c1';
const ANA = { userId: 'u-ana', displayName: 'Ana Novak', email: 'ana@example.com' };
const BOB = { userId: 'u-bob', displayName: 'Bob Brown', email: 'bob@example.com' };

const RELEASE: GroupSummary = {
  id: 'g1',
  name: 'Release managers',
  description: 'Ship and decide releases.',
  memberCount: 2,
};
const QA: GroupSummary = { id: 'g2', name: 'QA', description: null, memberCount: 0 };

const group = (summary: GroupSummary, members: Group['members']): Group => ({
  id: summary.id,
  name: summary.name,
  description: summary.description,
  members,
  createdAt: AT.start,
  updatedAt: AT.start,
});

describe('Groups', () => {
  let fixture: ComponentFixture<Groups>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  let navigate: ReturnType<typeof vi.spyOn>;
  let routes: Record<string, Answer>;

  async function open(groups: Answer, extra: Record<string, Answer> = {}) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    routes = {
      [`GET ${API}/groups`]: groups,
      [`GET ${API}/groups/g1`]: group(RELEASE, [ANA, BOB]),
      [`GET ${API}/groups/g2`]: group(QA, []),
      [`GET ${API}/groups/g1/usage`]: aGroupUsage(),
      [`GET ${API}/groups/g2/usage`]: { agents: [], grants: [], serviceIdentities: [] },
      [`GET ${API}/departures`]: { items: [] },
      [`GET ${API}/members`]: {
        items: [
          aMember({ ...ANA, principalId: IDS.alice }),
          aMember({ ...BOB, principalId: IDS.bob }),
        ],
      },
      ...extra,
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        notifier.provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(Groups);
    el = fixture.nativeElement;
    await answer();
  }

  const answer = async (extra: Record<string, Answer> = {}): Promise<TestRequest[]> => {
    const sent = await serve(http, { ...routes, ...extra });
    await fixture.whenStable();
    return sent;
  };
  const overlay = () => document.querySelector<HTMLElement>('.cdk-overlay-container')!;
  const openForm = async () => {
    fixture.componentRef.setInput('open', 'new');
    await answer();
  };
  const save = async (extra: Record<string, Answer>) => {
    submitForm(overlay().querySelector('form'));
    return answer(extra);
  };
  const row = (name: string) => el.querySelector<HTMLElement>(`[data-group="${name}"]`)!;

  afterEach(() => {
    http.verify();
    document.querySelector('.cdk-overlay-container')?.replaceChildren();
    fixture.destroy();
  });

  it('says of each group how many people it has and what it shares', async () => {
    await open({ items: [RELEASE, QA] });
    const said = (name: string) => words(row(name).querySelector('[data-testid=group-words]'));
    expect(said('Release managers')).toBe('2 people · 1 agent, 1 credential, 1 service account');
    expect(said('QA')).toBe('0 people · Shares nothing yet');
    expect(row('QA').querySelector('a')!.getAttribute('href')).toBe('/c/c1/groups/g2');
  });

  it('says when what a group may use cannot be read, and keeps the others', async () => {
    await open(
      { items: [RELEASE, QA] },
      { [`GET ${API}/groups/g1/usage`]: new Refuse(500, 'INTERNAL') },
    );
    expect(words(row('Release managers'))).toContain('Couldn’t read what it may use');
    expect(words(row('QA'))).toContain('Shares nothing yet');
  });

  it('says what a group is for when there is none', async () => {
    await open({ items: [] });
    expect(words(el)).toContain('No group yet');
    el.querySelector<HTMLElement>('[data-testid=new-group]')!.click();
    expect(navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ queryParams: { open: 'new' } }),
    );
  });

  it('creates a group with the people picked, and opens it', async () => {
    await open({ items: [QA] });
    await openForm();
    typeInto(overlay().querySelector('#group-name'), ' Release managers ');
    for (const box of overlay().querySelectorAll<HTMLElement>('[data-testid=people] input')) {
      box.click();
    }
    await answer();
    expect(words(overlay().querySelector('[data-testid=save-group]'))).toBe('Create with 2 people');
    const sent = await save({ [`POST ${API}/groups`]: group(RELEASE, [ANA, BOB]) });
    expect(sent[0].request.body).toEqual({
      name: 'Release managers',
      description: null,
      memberIds: ['u-ana', 'u-bob'],
    });
    expect(notify.success).toHaveBeenCalledWith('Release managers created', expect.any(String));
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'groups', 'g1']);
    expect(words(row('Release managers'))).toContain('2 people');
  });

  it('asks for a name, and says on it when another group has it', async () => {
    await open({ items: [QA] });
    await openForm();
    expect(await save({})).toEqual([]);
    expect(words(overlay())).toContain('Enter a name.');
    typeInto(overlay().querySelector('#group-name'), 'QA');
    await save({ [`POST ${API}/groups`]: new Refuse(409, 'DUPLICATE_GROUP_NAME') });
    expect(words(overlay())).toContain('A group with this name already exists.');
    expect(navigate).not.toHaveBeenCalled();
  });
});
