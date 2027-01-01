import { HttpErrorResponse } from '@angular/common/http';
import { IDS, JIRA_SKILL_MD } from '../../../testing/fixtures';
import { problem } from '../../../testing/test-helpers';
import {
  agentSkillUrl,
  emptyUpload,
  matchText,
  ownerText,
  SKILL_UPLOAD_MAX_BYTES,
  sharedWithText,
  skillVersionUrl,
  uploadBody,
  uploadDraftProblem,
  uploadFailure,
  usedByText,
} from './skill-labels';

const refused = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  new HttpErrorResponse({ status, error: { ...problem(status, code), ...extra } });

describe('the skills library’s words', () => {
  it('checks a draft before it is sent, and sends exactly one of the file and the text', () => {
    const problem = (skillMd: string) => uploadDraftProblem(emptyUpload(skillMd));
    expect(problem('')?.message).toContain('Write the SKILL.md');
    expect(problem('---\nname: Write_Ticket\n---\n')).toEqual({
      field: 'name',
      message: expect.stringContaining('lower-case letters and digits'),
    });
    expect(problem('---\nname: a\n---\nAsk.')?.field).toBe('description');
    expect(problem('---\nname: a\ndescription: b\n---\n')?.field).toBe('body');
    expect(problem(JIRA_SKILL_MD)).toBeNull();
    // What the fields cannot read is the server's to check.
    expect(problem('---\nname: [a]\n---\n')).toBeNull();
    expect(uploadDraftProblem(emptyUpload(JIRA_SKILL_MD), 'another')).toEqual({
      field: 'name',
      message:
        'A new version keeps the skill’s name: write name: another in the front matter of SKILL.md.',
    });
    expect(uploadDraftProblem({ ...emptyUpload(JIRA_SKILL_MD), source: 'zip' })).toEqual({
      field: 'file',
      message: 'Choose the zip of the skill’s folder.',
    });
    const big = new File(['x'], 'big.zip');
    Object.defineProperty(big, 'size', { value: SKILL_UPLOAD_MAX_BYTES + 1 });
    expect(uploadDraftProblem({ ...emptyUpload(), source: 'zip', file: big })?.message).toBe(
      'The zip may be at most 5 MiB.',
    );

    const zip = new File(['PK'], 'skill.zip');
    expect(uploadBody({ ...emptyUpload(JIRA_SKILL_MD), source: 'zip', file: zip })).toEqual({
      file: zip,
    });
    expect(uploadBody({ ...emptyUpload(JIRA_SKILL_MD), note: '  First version ' })).toEqual({
      skillMd: JIRA_SKILL_MD,
      note: 'First version',
    });
  });

  it.each([
    ['NOT_A_ZIP', 'The file is not a zip Tinfirm can read'],
    ['NO_SKILL_MD', 'The zip has no SKILL.md at its root'],
    ['FRONT_MATTER', 'SKILL.md starts with its front matter'],
    ['NAME', 'The name is 1 to 64 lower-case letters'],
    ['DESCRIPTION', 'The description is required'],
    ['KEY', 'only name, description, license, compatibility, metadata and allowed-tools'],
  ])('says the rule SKILL_INVALID names (%s)', (rule, text) => {
    const failure = uploadFailure(refused(400, 'SKILL_INVALID', { details: { rule } }));
    expect(failure.message).toContain(text);
    expect(failure.path).toBeNull();
  });

  it('names the file a refused path is in', () => {
    const failure = uploadFailure(
      refused(400, 'SKILL_INVALID', { details: { rule: 'PATH', path: 'scripts/../x.sh' } }),
    );
    expect(failure.message).toContain('A path in the zip is not accepted');
    expect(failure.path).toBe('scripts/../x.sh');
  });

  it.each([
    ['FILES', 'A skill holds at most 200 files.'],
    ['BYTES', 'A skill holds at most 5 MiB of files, uncompressed.'],
    ['UPLOAD', 'The zip may be at most 5 MiB.'],
    [
      'STORED',
      'Zipped again as the server stores it, the skill passes 5 MiB: make its files a little smaller.',
    ],
  ])('says the limit SKILL_TOO_LARGE names (%s)', (limit, text) => {
    expect(uploadFailure(refused(400, 'SKILL_TOO_LARGE', { details: { limit } })).message).toBe(
      `The skill is too large. ${text}`,
    );
  });

  it('names the skill a name is taken by, or must stay', () => {
    expect(uploadFailure(refused(409, 'DUPLICATE_SKILL_NAME'), 'write-jira-ticket').message).toBe(
      'The library already has a skill named write-jira-ticket. Name this one otherwise, or upload a new version of that skill from its page.',
    );
    expect(uploadFailure(refused(400, 'SKILL_NAME_CHANGED'), 'write-jira-ticket').message).toBe(
      'A new version keeps the skill’s name: write name: write-jira-ticket in the front matter of SKILL.md.',
    );
  });

  it('lists what the credential scan found, by name only', () => {
    const failure = uploadFailure(
      refused(422, 'SKILL_CONTAINS_CREDENTIAL', {
        credentialMatches: [{ kind: 'VAULT_SECRET', name: 'JIRA_TOKEN' }, 'GitHub token', 42],
      }),
    );
    expect(failure.heading).toBe('It contains a credential. Nothing was stored.');
    expect(failure.matches.map(matchText)).toEqual([
      'The secret JIRA_TOKEN of the company’s vault',
      'GitHub token',
    ]);
    expect(matchText({ kind: 'FORMAT', name: 'AWS access key' })).toBe('An AWS access key');
    expect(matchText({ kind: 'FORMAT', name: 'GitHub token' })).toBe('A GitHub token');
    expect(failure.matches).toEqual([
      { kind: 'VAULT_SECRET', name: 'JIRA_TOKEN' },
      { kind: null, name: 'GitHub token' },
    ]);
  });

  it('says whom a skill is shared with and how many agents use it', () => {
    expect(sharedWithText([], 0, [], 0)).toBe('Not shared');
    expect(sharedWithText(['Analysts'], 1, [], 2)).toBe('Analysts and 2 people');
    expect(sharedWithText([], 2, ['Carol Dvořák'], 1)).toBe('2 groups and Carol Dvořák');
    expect(usedByText(null)).toBe('');
    expect(usedByText(0)).toBe('No agent yet');
    expect(usedByText(1)).toBe('1 agent');
    expect(ownerText('Bob Svoboda', true)).toBe('yours');
    expect(ownerText('Bob Svoboda', false)).toBe('owned by Bob Svoboda');
    expect(ownerText(null, false)).toBe('owned by the company’s admins');
  });

  it('links a version’s zip, and an agent’s pinned skill', () => {
    expect(skillVersionUrl('c1', IDS.skill, 3)).toBe(
      `/api/companies/c1/skills/${IDS.skill}/versions/3/content`,
    );
    expect(agentSkillUrl('c1', IDS.agent, IDS.skill)).toBe(
      `/api/companies/c1/agents/${IDS.agent}/skills/${IDS.skill}/content`,
    );
  });
});
