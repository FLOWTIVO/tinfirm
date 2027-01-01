import { TestBed } from '@angular/core/testing';
import { ListChanges } from './list-changes';

describe('ListChanges', () => {
  it('counts the changes of each list on its own', () => {
    const changes = TestBed.inject(ListChanges);
    changes.changed('agents');
    changes.changed('agents');
    changes.changed('skills');
    expect([changes.count('agents'), changes.count('skills'), changes.count('triggers')]).toEqual([
      2, 1, 0,
    ]);
  });
});
