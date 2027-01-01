import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { MockInstance } from 'vitest';
import type { Skill } from '../../../api/generated/models';
import {
  aGroupSummary,
  aMember,
  aModelAccess,
  aSkill,
  aSkillVersion,
  aSkillVersionSummary,
  IDS,
  JIRA_SKILL_MD,
} from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  fakeScreen,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { SkillPage } from './skill-page';

const API = '/api/companies/c1';
const SKILL = `${API}/skills/${IDS.skill}`;
const LINK = `/c/c1/skills/${IDS.skill}`;

/** Alice, who reads; Bob, who owns the skill; and Carol. */
const MEMBERS = [
  aMember({ principalId: IDS.alice }),
  aMember({
    userId: IDS.bobUser,
    principalId: IDS.bob,
    displayName: 'Bob Svoboda',
    email: 'bob@acme.test',
  }),
  aMember({
    userId: IDS.carolUser,
    principalId: IDS.carol,
    displayName: 'Carol Dvořák',
    email: 'carol@acme.test',
  }),
];

const PHONE = 24;

describe('SkillPage', () => {
  let fixture: ComponentFixture<SkillPage>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let navigate: MockInstance<Router['navigate']>;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  interface At {
    readonly rem?: number;
    readonly part?: string;
    readonly version?: string;
    readonly me?: string;
    readonly routes?: Record<string, Answer>;
  }

  async function open(skill: Skill | Refuse, at: At = {}): Promise<void> {
    fakeScreen(at.rem ?? 64);
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      imports: [SkillPage],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('MEMBER').provider,
        notifier.provider,
      ],
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SkillPage);
    fixture.componentRef.setInput('skillId', IDS.skill);
    fixture.componentRef.setInput('part', at.part);
    fixture.componentRef.setInput('version', at.version);
    el = fixture.nativeElement;
    await answer({
      [`GET ${SKILL}`]: skill,
      [`GET ${API}/me/model-access`]: aModelAccess({ principalId: at.me ?? IDS.alice }),
      ...at.routes,
    });
  }

  /** Answers what the page reads, and what a test expects besides. */
  const answer = (routes: Record<string, Answer> = {}): Promise<TestRequest[]> =>
    serve(http, {
      [`GET ${API}/groups`]: { items: [aGroupSummary()] },
      [`GET ${API}/members`]: { items: MEMBERS },
      [`GET ${SKILL}/versions/4`]: aSkillVersion({ version: 4 }),
      [`GET ${SKILL}/versions/3`]: aSkillVersion(),
      [`GET ${SKILL}/versions/1`]: aSkillVersion({
        ...aSkillVersionSummary({ version: 1, fileCount: 1 }),
        description: 'Writes a Jira ticket.',
        files: [{ path: 'SKILL.md', sizeBytes: 120 }],
        skillMd:
          '---\nname: write-jira-ticket\ndescription: Writes a Jira ticket.\nlicense: MIT\n---\n\nWrite it.\n',
      }),
      ...routes,
    });

  async function go(part: string | undefined, version?: string): Promise<void> {
    fixture.componentRef.setInput('part', part);
    fixture.componentRef.setInput('version', version);
    await answer();
  }

  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
    document.querySelector('.cdk-overlay-container')?.replaceChildren();
  });

  /** Looks in the page and in what opens over it. */
  const q = <T extends Element = HTMLElement>(id: string) =>
    document.body.querySelector<T>(`[data-testid=${id}]`);
  const rows = (selector: string) => [...el.querySelectorAll<HTMLElement>(selector)];
  const editable = (overrides: Partial<Skill> = {}) =>
    aSkill({ editableByMe: true, agentCount: 2, ...overrides });
  async function pick(action: string): Promise<void> {
    q('skill-menu')!.click();
    await settle();
    q(action)!.click();
    await settle();
  }

  it('shows the text an agent reads, and beside it its sharing, files and versions', async () => {
    await open(aSkill());
    expect(words(q('page-title'))).toBe('write-jira-ticket');
    expect(words(q('skill-meta'))).toBe('Version 3, owned by Bob Svoboda');
    expect(words(q('skill-description'))).toContain('Writes a Jira ticket from a brief');
    expect(words(q('skill-text'))).toBe('Read the brief, then fill templates/ticket.md.');

    expect(words(q('skill-files'))).toContain('2 files, 2.0 KiB');
    expect(rows('[data-testid=skill-files] [data-path]').map((li) => li.dataset['path'])).toEqual([
      'SKILL.md',
      'templates/ticket.md',
    ]);
    const versions = rows('[data-testid=skill-versions] li');
    expect(versions.map((li) => li.dataset['version'])).toEqual(['3', '2', '1']);
    expect(versions[0].querySelector('a')?.getAttribute('aria-current')).toBe('page');
    expect(words(versions[1])).toContain('No note');
    expect(words(versions[0])).toContain('Bob Svoboda,');
    const download = versions[0].querySelector('[data-testid=download-version]')!;
    expect(download.getAttribute('href')).toBe(`${SKILL}/versions/3/content`);
    expect(download.getAttribute('download')).toBe('write-jira-ticket-v3.zip');

    // Who does not edit it reads whom it is shared with, and changes nothing.
    expect(words(q('skill-sharing'))).toContain('Analysts, 2 members');
    expect(words(q('skill-sharing'))).toContain(
      'Only Bob Svoboda and the company’s admins change it.',
    );
    for (const id of ['change-sharing', 'new-version', 'skill-used-by']) expect(q(id)).toBeNull();
    q('skill-menu')!.click();
    await settle();
    expect(q('download-skill')).not.toBeNull();
    expect(q('delete-skill')).toBeNull();
  });

  it('has a tab for each part on a phone', async () => {
    await open(editable(), { rem: PHONE, me: IDS.bob });
    expect(words(q('skill-meta'))).toBe('Version 3, yours');
    expect(rows('[role=tab]').map((tab) => words(tab))).toEqual([
      'Text',
      'Versions',
      'Shared with',
    ]);
    expect(words(q('skill-used-by'))).toBe('Used by 2 agents Each keeps the version it has');
    expect(q('skill-versions')).toBeNull();
    expect(words(q('page-foot'))).toBe('New version');

    q('tab-versions')!.click();
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'skills', IDS.skill, 'versions'], {
      queryParamsHandling: 'preserve',
      replaceUrl: true,
    });
    await go('versions');
    expect(words(rows('[data-testid=skill-versions] li')[2])).toContain('1 file, 512 B');
    expect(rows('[data-testid=view-version]')[2].getAttribute('href')).toBe(`${LINK}/versions/1`);
  });

  it('opens an older version: beside the rest on a computer', async () => {
    await open(aSkill(), { part: 'versions', version: '1' });
    expect(q('version-view')?.dataset['version']).toBe('1');
    expect(words(q('skill-meta'))).toContain('Version 1, by Bob Svoboda');
    expect(words(q('not-latest'))).toContain('Not the latest. Version 3 is.');
    expect(q('not-latest')?.querySelector('a')?.getAttribute('href')).toBe(LINK);
    // A licence and the tools it allows are of the file too.
    expect(words(q('skill-front-matter'))).toBe('license: MIT');
    expect(words(q('skill-text'))).toContain('Write it.');
  });

  it('opens an older version as a screen of its own on a phone', async () => {
    await open(editable(), { rem: PHONE, part: 'versions', version: '1' });
    expect(words(q('page-title'))).toBe('Version 1');
    expect(words(q('skill-meta'))).toBe('write-jira-ticket');
    expect(words(q('version-view'))).toContain('First version By Bob Svoboda,');
    expect(q('page-back')?.getAttribute('href')).toBe(`${LINK}/versions`);
    expect(q('download-viewed')?.getAttribute('href')).toBe(`${SKILL}/versions/1/content`);
    expect(q('skill-used-by')).toBeNull();
    expect(q('page-foot')).toBeNull();
  });

  it('shows the latest for a version it does not have', async () => {
    await open(aSkill(), { part: 'versions', version: '9' });
    expect(q('version-view')?.dataset['version']).toBe('3');
  });

  // --- A new version ---------------------------------------------------------------------------

  it('saves a new version from the latest text, which no agent moves to', async () => {
    await open(editable(), { part: 'new-version' });
    expect(words(q('page-title'))).toBe('New version');
    expect(words(q('upload-state'))).toBe('write-jira-ticket, version 4');
    // It keeps its name, and version 3 has a template that the text alone leaves out.
    expect(el.querySelector('#skill-name')).toBeNull();
    expect(words(q('drops-files'))).toBe(
      'Writing keeps only the text. Upload a zip to keep its 1 other file.',
    );
    const body = el.querySelector<HTMLTextAreaElement>('#skill-body')!;
    expect(body.value).toBe('Read the brief, then fill templates/ticket.md.\n');
    typeInto(body, `${body.value}Add the labels.\n`);
    typeInto(el.querySelector('#skill-note'), 'Adds the labels');
    submitForm(q('skill-upload'));
    await settle();

    const req = http.expectOne({ method: 'POST', url: `${SKILL}/versions` });
    const sent = req.request.body as FormData;
    expect(sent.get('skillMd')).toBe(`${JIRA_SKILL_MD}Add the labels.\n`);
    expect(sent.get('note')).toBe('Adds the labels');
    const stored = editable();
    req.flush(
      {
        ...stored,
        latestVersion: 4,
        versions: [
          aSkillVersionSummary({ version: 4, fileCount: 1, note: 'Adds the labels' }),
          ...stored.versions,
        ],
      },
      { status: 201, statusText: 'Created' },
    );
    await settle();
    expect(notify.success).toHaveBeenCalledWith(
      'Version 4 stored',
      'No agent moves to it by itself: their editors see that it is there.',
    );
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'skills', IDS.skill], {
      queryParams: { write: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    await go(undefined);
    expect(q('version-view')?.dataset['version']).toBe('4');
  });

  it('says when the files are the latest version’s, and stores nothing', async () => {
    await open(editable(), { part: 'new-version' });
    submitForm(q('skill-upload'));
    await settle();
    http
      .expectOne({ method: 'POST', url: `${SKILL}/versions` })
      .flush(editable(), { status: 200, statusText: 'OK' });
    await settle();
    expect(notify.warning).toHaveBeenCalledWith(
      'Nothing new to store',
      'These are the same files as version 3, so no version was added.',
    );
    expect(notify.success).not.toHaveBeenCalled();
  });

  it('says the name a new version must keep, before sending and when the zip changed it', async () => {
    await open(editable(), { part: 'new-version' });
    fixture.componentRef.setInput('write', 'file');
    await settle();
    const kept =
      'A new version keeps the skill’s name: write name: write-jira-ticket in the front matter of SKILL.md.';
    typeInto(
      el.querySelector('#skill-skillMd'),
      '---\nname: write-ticket\ndescription: x\n---\nDo it.',
    );
    submitForm(q('skill-upload'));
    await settle();
    http.expectNone({ method: 'POST', url: `${SKILL}/versions` });
    expect(words(el.querySelector('[data-field=skillMd] [role=alert]'))).toBe(kept);

    fixture.componentRef.setInput('write', undefined);
    await settle();
    el.querySelector<HTMLInputElement>('#skill-source-zip')!.click();
    await settle();
    const input = q<HTMLInputElement>('skill-zip-file')!;
    Object.defineProperty(input, 'files', { value: [new File(['PK'], 'v4.zip')] });
    input.dispatchEvent(new Event('change'));
    await settle();
    submitForm(q('skill-upload'));
    await answer({ [`POST ${SKILL}/versions`]: new Refuse(400, 'SKILL_NAME_CHANGED') });
    expect(words(q('upload-error'))).toBe(kept);
  });

  it('starts from what the skill says of itself when its text cannot be read', async () => {
    await open(editable(), {
      part: 'new-version',
      routes: { [`GET ${SKILL}/versions/3`]: new Refuse(500, 'INTERNAL') },
    });
    expect(el.querySelector<HTMLTextAreaElement>('#skill-description')?.value).toBe(
      'Writes a Jira ticket from a brief, with acceptance criteria.',
    );
    expect(el.querySelector<HTMLTextAreaElement>('#skill-body')?.value).toBe('');
  });

  it('opens no new version to who does not edit it', async () => {
    await open(aSkill(), { part: 'new-version' });
    expect(q('skill-upload')).toBeNull();
    expect(q('version-view')).not.toBeNull();
  });

  // --- Sharing ---------------------------------------------------------------------------------

  it.each([
    ['in a tab of a phone', PHONE],
    ['in a panel of a computer', 64],
  ])('shares it with groups and people, %s', async (_, rem) => {
    await open(editable(), { rem, part: 'sharing' });
    const sharing = q('share-skill')!;
    expect(words(sharing)).toContain('They may read it and add it to the agents they edit.');
    // Its owner is not listed: they see it already.
    expect(
      [...sharing.querySelectorAll<HTMLElement>('[data-person]')].map((li) => li.dataset['person']),
    ).toEqual([IDS.alice, IDS.carol]);
    expect(q<HTMLButtonElement>('save-shares')!.disabled).toBe(true);
    sharing.querySelector<HTMLInputElement>(`[data-group="${IDS.analysts}"] input`)!.click();
    sharing.querySelector<HTMLInputElement>(`[data-person="${IDS.carol}"] input`)!.click();
    await settle();
    q('save-shares')!.click();
    const served = await answer({
      [`PUT ${SKILL}/shares`]: editable({
        shareGroupIds: [],
        sharePrincipalIds: [IDS.carol],
        memberShares: [{ principalId: IDS.carol, userId: IDS.carolUser, name: 'Carol Dvořák' }],
      }),
    });
    expect(served[0].request.body).toEqual({ groupIds: [], principalIds: [IDS.carol] });
    expect(notify.success).toHaveBeenCalledWith(
      'Sharing saved',
      'Taking a share from someone takes the skill from no agent that has it.',
    );
    expect(q<HTMLButtonElement>('save-shares')!.disabled).toBe(true);
    // The panel closes; a tab stays.
    expect(navigate).toHaveBeenCalledTimes(rem === PHONE ? 0 : 1);
  });

  it('forgets what was ticked and not saved', async () => {
    await open(editable(), { rem: PHONE, part: 'sharing' });
    const analysts = () =>
      q('share-skill')!.querySelector<HTMLInputElement>(`[data-group="${IDS.analysts}"] input`)!;
    analysts().click();
    await settle();
    expect(analysts().checked).toBe(false);
    await go(undefined);
    await go('sharing');
    expect(analysts().checked).toBe(true);
  });

  it('says why the sharing was refused', async () => {
    await open(editable(), { rem: PHONE, part: 'sharing' });
    q('share-skill')!
      .querySelector<HTMLInputElement>(`[data-person="${IDS.carol}"] input`)!
      .click();
    await settle();
    q('save-shares')!.click();
    await answer({ [`PUT ${SKILL}/shares`]: new Refuse(409, 'X', { detail: 'Carol left.' }) });
    expect(words(q('share-error'))).toContain('Carol left.');
  });

  // --- Delete ----------------------------------------------------------------------------------

  it('deletes it once confirmed, saying that the agents that have it keep it', async () => {
    await open(editable());
    await pick('delete-skill');
    const dialog = q('delete-dialog')!;
    expect(words(dialog)).toContain('Delete write-jira-ticket?');
    expect(words(dialog)).toContain('It leaves the library and its name is free again.');
    expect(words(dialog)).toContain('Also remove it from the 2 agents');
    expect(words(q('delete-consequence'))).toBe('Otherwise they keep the version they have');
    q('confirm-delete')!.click();
    await settle();
    http
      .expectOne({ method: 'DELETE', url: SKILL })
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    expect(notify.success).toHaveBeenCalledWith(
      'write-jira-ticket deleted',
      'The agents that have it keep their version.',
    );
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'skills'], {
      queryParamsHandling: 'preserve',
    });
  });

  it('removes it from the agents that have it when asked', async () => {
    await open(editable());
    await pick('delete-skill');
    q<HTMLInputElement>('remove-from-agents')!.click();
    await settle();
    expect(words(q('delete-consequence'))).toBe(
      'They lose it at their next turn, also agents you don’t edit',
    );
    q('confirm-delete')!.click();
    await settle();
    http
      .expectOne((r) => r.method === 'DELETE' && r.params.get('removeFromAgents') === 'true')
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    expect(notify.success).toHaveBeenCalledWith(
      'write-jira-ticket deleted',
      'It was removed from the agents that had it.',
    );
  });

  it('asks about no agent when none has it, and says why a delete was refused', async () => {
    await open(editable({ agentCount: 0 }));
    expect(words(q('skill-used-by'))).toContain('Used by no agent yet');
    await pick('delete-skill');
    expect(q('remove-from-agents')).toBeNull();
    q('confirm-delete')!.click();
    await answer({ [`DELETE ${SKILL}`]: new Refuse(403, 'SKILL_NOT_EDITABLE') });
    expect(words(q('delete-error'))).toContain(
      'Only the skill’s owner and the company’s admins can change this skill.',
    );
    expect(navigate).not.toHaveBeenCalled();
  });

  it('shows the not-found page for a skill the reader does not see', async () => {
    await open(new Refuse(404, 'NOT_FOUND'));
    expect(el.querySelector('app-not-found')).not.toBeNull();
    expect(q('skill-page')).toBeNull();
  });
});
