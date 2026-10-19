import { groupEntriesByRequest } from './schedule-entries';

const id = (value: string) => ({ toString: () => value });

describe('groupEntriesByRequest', () => {
  it('groups by the string form of request_id and keeps entry order', () => {
    const first = { request_id: id('a'), date: 1 };
    const second = { request_id: id('b'), date: 2 };
    const third = { request_id: id('a'), date: 3 };

    const grouped = groupEntriesByRequest([first, second, third]);

    expect([...grouped.keys()]).toEqual(['a', 'b']);
    expect(grouped.get('a')).toEqual([first, third]);
    expect(grouped.get('b')).toEqual([second]);
  });

  it('returns an empty map for no entries', () => {
    expect(groupEntriesByRequest([]).size).toBe(0);
  });
});
