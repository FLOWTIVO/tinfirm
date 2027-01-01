import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { MockInstance } from 'vitest';
import { aSkill, IDS, JIRA_SKILL_MD } from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { NewSkill } from './new-skill';

const SKILLS = '/api/companies/c1/skills';

describe('NewSkill', () => {
  let fixture: ComponentFixture<NewSkill>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let navigate: MockInstance<Router['navigate']>;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  async function open(): Promise<void> {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      imports: [NewSkill],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('MEMBER').provider,
        notifier.provider,
      ],
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(NewSkill);
    el = fixture.nativeElement;
    await settle();
  }

  afterEach(() => http.verify());

  const $ = <T extends Element = HTMLElement>(selector: string) => el.querySelector<T>(selector);
  const submit = async () => {
    submitForm($('[data-testid=skill-upload]'));
    await settle();
  };
  const field = (name: string) => $<HTMLInputElement>(`#skill-${name}`)!;
  const says = (name: string) => words($(`[data-field=${name}] [role=alert]`));
  /** Fills in the three fields of a skill. */
  async function fill(name: string, description: string, body: string): Promise<void> {
    typeInto(field('name'), name);
    typeInto(field('description'), description);
    typeInto(field('body'), body);
    await settle();
  }
  const fillJira = () =>
    fill(
      'write-jira-ticket',
      'Writes a Jira ticket from a brief, with acceptance criteria.',
      'Read the brief, then fill templates/ticket.md.',
    );

  /** Picks a file in the zip field. */
  async function pick(file: File): Promise<void> {
    $<HTMLInputElement>('#skill-source-zip')!.click();
    await settle();
    const input = $<HTMLInputElement>('[data-testid=skill-zip-file]')!;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    await settle();
  }

  it('makes the SKILL.md of its name, when to read it and what to do', async () => {
    await open();
    expect(words($('[data-testid=upload-state]'))).toBe('Private to you until you share it');
    await fillJira();
    typeInto(field('note'), 'First version');
    await submit();
    const req = http.expectOne({ method: 'POST', url: SKILLS });
    const body = req.request.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('skillMd')).toBe(
      '---\nname: write-jira-ticket\ndescription: Writes a Jira ticket from a brief, with acceptance criteria.\n---\nRead the brief, then fill templates/ticket.md.',
    );
    expect(body.get('note')).toBe('First version');
    expect(body.get('file')).toBeNull();
    req.flush(aSkill({ latestVersion: 1 }), { status: 201, statusText: 'Created' });
    await settle();
    expect(notify.success).toHaveBeenCalledWith(
      'write-jira-ticket created',
      'Version 1, private to you until you share it.',
    );
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'skills', IDS.skill], {
      queryParams: { write: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  });

  it('takes the whole SKILL.md, and keeps in it what was filled in', async () => {
    await open();
    await fill('open-a-release', 'Before: a release', 'Ask which version it is.');
    expect($('[data-testid=write-file]')?.getAttribute('href')).toBe('/c/c1/skills/new?write=file');
    fixture.componentRef.setInput('write', 'file');
    await settle();
    expect(words($('h1'))).toBe('SKILL.md');
    expect(field('skillMd').value).toBe(
      '---\nname: open-a-release\ndescription: "Before: a release"\n---\nAsk which version it is.',
    );
    typeInto(field('skillMd'), JIRA_SKILL_MD);
    fixture.componentRef.setInput('write', undefined);
    await settle();
    expect(field('name').value).toBe('write-jira-ticket');
    expect(field('body').value).toBe('Read the brief, then fill templates/ticket.md.\n');
  });

  it('shows a front matter that is more than fields only as the whole file', async () => {
    await open();
    fixture.componentRef.setInput('write', 'file');
    await settle();
    typeInto(field('skillMd'), '# No front matter');
    fixture.componentRef.setInput('write', undefined);
    await settle();
    expect(words($('[data-testid=fields-unread]'))).toContain('Write the whole SKILL.md instead');
    expect(field('name')).toBeNull();
  });

  it('says at each field what is missing, before sending anything', async () => {
    await open();
    await fill('Open A Release', '', '');
    await submit();
    expect(says('name')).toContain('1 to 64 lower-case letters and digits');
    expect(document.activeElement).not.toBe(field('description'));
    typeInto(field('name'), 'open-a-release');
    await submit();
    expect(says('name')).toBeUndefined();
    expect(says('description')).toBe('Say when an agent should read it.');
    typeInto(field('description'), 'Before a release');
    await submit();
    expect(says('body')).toBe('Write what it should do.');
    http.expectNone(SKILLS);
  });

  it('uploads a zip of the folder instead', async () => {
    await open();
    const zip = new File(['PK'], 'write-jira-ticket.zip', { type: 'application/zip' });
    await pick(zip);
    expect(words($('[data-testid=skill-zip-chosen]'))).toContain('write-jira-ticket.zip');
    await submit();
    const req = http.expectOne({ method: 'POST', url: SKILLS });
    const body = req.request.body as FormData;
    expect(body.get('file')).toBeInstanceOf(File);
    expect(body.get('skillMd')).toBeNull();
    expect(body.get('note')).toBeNull();
    req.flush(aSkill({ latestVersion: 1 }), { status: 201, statusText: 'Created' });
    await settle();
    expect(navigate).toHaveBeenCalled();
  });

  it('asks for the zip before sending anything', async () => {
    await open();
    $<HTMLInputElement>('#skill-source-zip')!.click();
    await settle();
    await submit();
    http.expectNone(SKILLS);
    expect(says('file')).toBe('Choose the zip of the skill’s folder.');
  });

  it('says the rule the server refused, and the file it names', async () => {
    await open();
    await pick(new File(['PK'], 'skill.zip'));
    await submit();
    http.expectOne({ method: 'POST', url: SKILLS }).flush(
      {
        ...problem(400, 'SKILL_INVALID'),
        details: { rule: 'PATH', path: 'C:/scripts/run.sh' },
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await settle();
    const error = $('[data-testid=upload-error]')!;
    expect(error.textContent).toContain('A path in the zip is not accepted');
    expect(error.querySelector('[data-testid=upload-error-path] code')?.textContent).toBe(
      'C:/scripts/run.sh',
    );
    expect(navigate).not.toHaveBeenCalled();
  });

  it('says the limit an upload broke', async () => {
    await open();
    await pick(new File(['PK'], 'skill.zip'));
    await submit();
    http
      .expectOne({ method: 'POST', url: SKILLS })
      .flush(
        { ...problem(400, 'SKILL_TOO_LARGE'), details: { limit: 'FILES' } },
        { status: 400, statusText: 'Bad Request' },
      );
    await settle();
    expect(words($('[data-testid=upload-error]'))).toBe(
      'The skill is too large. A skill holds at most 200 files.',
    );
  });

  it('names the skill that has the name already', async () => {
    await open();
    await fillJira();
    await submit();
    http
      .expectOne({ method: 'POST', url: SKILLS })
      .flush(problem(409, 'DUPLICATE_SKILL_NAME'), { status: 409, statusText: 'Conflict' });
    await settle();
    expect($('[data-testid=upload-error]')?.textContent).toContain(
      'The library already has a skill named write-jira-ticket.',
    );
  });

  it('lists what the credential scan found, never a value', async () => {
    await open();
    await fill('write-jira-ticket', 'Writes a ticket', 'Token: ghp_secret');
    await submit();
    http.expectOne({ method: 'POST', url: SKILLS }).flush(
      {
        ...problem(422, 'SKILL_CONTAINS_CREDENTIAL'),
        credentialMatches: [
          { kind: 'FORMAT', name: 'GitHub token' },
          { kind: 'VAULT_SECRET', name: 'JIRA_TOKEN' },
        ],
      },
      { status: 422, statusText: 'Unprocessable Entity' },
    );
    await settle();
    const error = $('[data-testid=upload-error]')!;
    expect(error.textContent).toContain('It contains a credential. Nothing was stored.');
    expect(
      [...error.querySelectorAll('[data-testid=upload-matches] li')].map((li) => words(li)),
    ).toEqual(['A GitHub token', 'The secret JIRA_TOKEN of the company’s vault']);
    expect(error.textContent).not.toContain('ghp_secret');
  });
});
