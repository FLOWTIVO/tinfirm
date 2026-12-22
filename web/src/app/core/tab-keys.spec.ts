import { tabKeyTarget } from './tab-keys';

describe('tabKeyTarget', () => {
  const ids = ['when', 'agent', 'team'] as const;

  it('moves along the tabs, round at both ends', () => {
    expect(tabKeyTarget('ArrowRight', ids, 'when')).toBe('agent');
    expect(tabKeyTarget('ArrowDown', ids, 'team')).toBe('when');
    expect(tabKeyTarget('ArrowLeft', ids, 'when')).toBe('team');
    expect(tabKeyTarget('ArrowUp', ids, 'agent')).toBe('when');
    expect(tabKeyTarget('Home', ids, 'team')).toBe('when');
    expect(tabKeyTarget('End', ids, 'when')).toBe('team');
  });

  it('leaves every other key to the page, and the up and down arrows beside a row of tabs', () => {
    expect(tabKeyTarget('Enter', ids, 'when')).toBeNull();
    expect(tabKeyTarget('ArrowDown', ids, 'when', false)).toBeNull();
    expect(tabKeyTarget('ArrowUp', ids, 'when', false)).toBeNull();
    expect(tabKeyTarget('ArrowRight', ids, 'when', false)).toBe('agent');
  });
});
