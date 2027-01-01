import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { settle } from '../testing/test-helpers';
import { eachResource } from './each-resource';

describe('eachResource', () => {
  const params = signal<{ companyId: string; ids: string[] } | undefined>(undefined);
  const load = vi.fn<(companyId: string, id: string) => Promise<string>>();

  const create = () => TestBed.runInInjectionContext(() => eachResource({ params, load }));

  beforeEach(() => {
    params.set(undefined);
    load.mockReset().mockImplementation((companyId, id) => Promise.resolve(`${companyId}-${id}`));
  });

  it('reads each row once, as the rows come in', async () => {
    const reads = create();
    await settle();
    expect(load).not.toHaveBeenCalled();
    params.set({ companyId: 'c1', ids: ['a'] });
    await settle();
    params.set({ companyId: 'c1', ids: ['a', 'b'] });
    await settle();
    expect(load.mock.calls).toEqual([
      ['c1', 'a'],
      ['c1', 'b'],
    ]);
    expect(reads.of('b')).toEqual({ value: 'c1-b', error: null });
    expect(reads.of('z')).toBeNull();
  });

  it('keeps one row’s failure to that row, and reads it again', async () => {
    const refused = new Error('no');
    load.mockRejectedValueOnce(refused);
    const reads = create();
    params.set({ companyId: 'c1', ids: ['a', 'b'] });
    await settle();
    expect(reads.of('a')).toEqual({ value: null, error: refused });
    expect(reads.of('b')?.value).toBe('c1-b');
    reads.reload(['a']);
    await settle();
    expect(reads.of('a')).toEqual({ value: 'c1-a', error: null });
  });

  it('starts over in another company, and drops what the first still answers', async () => {
    let late: (value: string) => void = () => undefined;
    load.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
    const reads = create();
    params.set({ companyId: 'c1', ids: ['a'] });
    await settle();
    params.set({ companyId: 'c2', ids: ['a'] });
    await settle();
    late('c1-a');
    await settle();
    expect(reads.of('a')?.value).toBe('c2-a');
  });

  it('forgets what was read once nothing may be asked, and reads it again after', async () => {
    const reads = create();
    params.set({ companyId: 'c1', ids: ['a'] });
    await settle();
    params.set(undefined);
    await settle();
    expect(reads.of('a')).toBeNull();
    params.set({ companyId: 'c1', ids: ['a'] });
    await settle();
    expect(reads.of('a')?.value).toBe('c1-a');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('takes a value the server answered to a change', async () => {
    const reads = create();
    params.set({ companyId: 'c1', ids: ['a'] });
    await settle();
    reads.put('a', 'changed');
    expect(reads.of('a')?.value).toBe('changed');
  });

  it('drops a read that a change or a newer read overtook', async () => {
    const late: ((value: string) => void)[] = [];
    load.mockImplementation(() => new Promise((resolve) => late.push(resolve)));
    const reads = create();
    params.set({ companyId: 'c1', ids: ['a'] });
    await settle();
    reads.put('a', 'changed');
    late[0]('before the change');
    await settle();
    expect(reads.of('a')?.value).toBe('changed');
    reads.reload(['a']);
    reads.reload(['a']);
    await settle();
    late[2]('newest');
    late[1]('older');
    await settle();
    expect(reads.of('a')?.value).toBe('newest');
  });
});
