import { JIRA_SKILL_MD } from '../../../testing/fixtures';
import { SKILL_MD_TEMPLATE } from './skill-labels';
import { readSkillText, type SkillTextChange, writeSkillText } from './skill-text';

const skill = (front: string, body = 'Ask first.\n') => `---\n${front}\n---\n\n${body}`;

describe('readSkillText', () => {
  it('reads the name, when to read it, and the instructions', () => {
    expect(readSkillText(skill('name: open-a-release\ndescription: Before a release.'))).toEqual({
      name: 'open-a-release',
      description: 'Before a release.',
      body: 'Ask first.\n',
      others: '',
    });
  });

  it('reads each way YAML writes a text', () => {
    const description = (yaml: string) =>
      readSkillText(skill(`name: a\ndescription: ${yaml}\nlicense: MIT`))?.description;
    expect(description('"Titles: say \\"what\\"."')).toBe('Titles: say "what".');
    expect(description("'It''s for Jira'")).toBe("It's for Jira");
    expect(description('Plain # with a comment')).toBe('Plain');
    expect(description('Goes on\n  in the next line')).toBe('Goes on in the next line');
    expect(description('>-\n  Folded\n  in two\n\n  parts')).toBe('Folded in two\nparts');
    expect(description('|\n  One\n    two')).toBe('One\n  two');
    expect(description('')).toBe('');
  });

  it('keeps the other keys as they are written', () => {
    const text = skill('name: a\nlicense: MIT\ndescription: B\nmetadata:\n  team: shop');
    expect(readSkillText(text)?.others).toBe('license: MIT\nmetadata:\n  team: shop');
  });

  it('leaves to the whole file what fields cannot show', () => {
    expect(readSkillText('# Just Markdown\n')).toBeNull();
    expect(readSkillText('---\nname: a\n')).toBeNull();
    expect(readSkillText(skill('name: a\ndescription: [one, two]'))).toBeNull();
    expect(readSkillText(skill('name: a\ndescription: "no end'))).toBeNull();
  });
});

describe('writeSkillText', () => {
  it('fills in the front matter of a new skill', () => {
    let text = writeSkillText(SKILL_MD_TEMPLATE, { name: 'open-a-release' });
    text = writeSkillText(text, { description: 'Before opening a release in GitHub.' });
    text = writeSkillText(text, { body: '1. Ask which version it is.' });
    expect(text).toBe(
      '---\nname: open-a-release\ndescription: Before opening a release in GitHub.\n---\n1. Ask which version it is.',
    );
  });

  it('changes nothing that was not changed', () => {
    expect(writeSkillText(JIRA_SKILL_MD, {})).toBe(JIRA_SKILL_MD);
    const same = readSkillText(JIRA_SKILL_MD)!;
    expect(
      writeSkillText(JIRA_SKILL_MD, {
        name: same.name,
        description: same.description,
        body: same.body,
      }),
    ).toBe(JIRA_SKILL_MD);
    const text = skill('# ours\ndescription: >\n  Old\n  words\nlicense: MIT\nname: a');
    expect(writeSkillText(text, { description: 'New words' })).toBe(
      skill('# ours\ndescription: New words\nlicense: MIT\nname: a'),
    );
    expect(writeSkillText(text, { description: 'New', name: 'b' })).toBe(
      skill('# ours\ndescription: New\nlicense: MIT\nname: b'),
    );
  });

  it('reads back whatever was typed', () => {
    const typed: SkillTextChange[] = [
      { description: 'How we word a ticket: title, problem. Read it before Jira.' },
      { description: '"Quoted" and \\ back' },
      { description: 'With a # sign ' },
      { description: '- not a list' },
      { description: 'yes' },
      { description: '12' },
      { description: 'two\nlines' },
      { name: 'Not: a name' },
      { name: '' },
      { body: '\n\nAfter two empty lines' },
      { body: '---\nA rule first' },
      { body: '' },
    ];
    for (const start of [SKILL_MD_TEMPLATE, JIRA_SKILL_MD, '---\nname: a\n---\nNo gap']) {
      for (const change of typed) {
        const before = readSkillText(start)!;
        expect(readSkillText(writeSkillText(start, change))).toEqual({ ...before, ...change });
      }
    }
  });
});
