import type { ConversationReader } from '../api/generated/models';
import { readsSummary } from './conversation-reads';

const OLGA: ConversationReader = {
  userId: 'u-olga',
  name: 'Olga Owner',
  firstReadAt: '2026-10-12T09:00:00Z',
  lastReadAt: '2026-10-12T09:00:00Z',
  reads: 1,
  kinds: ['conversation'],
};

describe('readsSummary', () => {
  it.each<[string, ConversationReader[], string]>([
    ['nobody', [], 'nobody has'],
    ['one read', [OLGA], 'read once'],
    ['three reads', [{ ...OLGA, reads: 3 }], 'read 3 times'],
    ['two readers', [OLGA, { ...OLGA, userId: 'u-other', name: 'Otto Owner' }], '2 people read it'],
  ])('says who read it in a few words: %s', (_case, readers, says) => {
    expect(readsSummary(readers)).toBe(says);
  });
});
