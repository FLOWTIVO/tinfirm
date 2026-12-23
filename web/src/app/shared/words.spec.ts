import { capitalised, joinWords, plural, withPeriod } from './words';

describe('words', () => {
  it('counts with the noun in its number', () => {
    expect(plural(1, 'question')).toBe('1 question');
    expect(plural(0, 'question')).toBe('0 questions');
    expect(plural(3, 'repository', 'repositories')).toBe('3 repositories');
  });

  it('joins names as a sentence lists them', () => {
    expect(joinWords([])).toBe('');
    expect(joinWords(['Ann'])).toBe('Ann');
    expect(joinWords(['Ann', 'Bob'])).toBe('Ann and Bob');
    expect(joinWords(['Ann', 'Bob', 'Cleo'])).toBe('Ann, Bob and Cleo');
  });

  it('makes a sentence of a text', () => {
    expect(capitalised('jira answered 401')).toBe('Jira answered 401');
    expect(capitalised('')).toBe('');
    expect(withPeriod(' Jira answered 401 ')).toBe('Jira answered 401.');
    expect(withPeriod('Really?')).toBe('Really?');
  });
});
