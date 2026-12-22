import { without } from './maps';

describe('without', () => {
  it('copies the map without the key', () => {
    const map = new Map([
      ['a', 1],
      ['b', 2],
    ]);
    expect([...without(map, 'a')]).toEqual([['b', 2]]);
    expect(map.size).toBe(2);
  });

  it('is the same map when it has no such key', () => {
    const map = new Map([['a', 1]]);
    expect(without(map, 'b')).toBe(map);
  });
});
