import { describe, expect, it } from 'vitest';
import { filterValidSelectedGroupIds, mergeScannedGroups } from '../../src/modules/groups';
import { InMemoryStorageAdapter } from '../../src/modules/storage';

describe('groups and storage', () => {
  it('marks missing groups unavailable and filters invalid selections', () => {
    const existing = {
      g1: { id: 'g1', name: 'Old Name', url: 'https://x.com/i/chat/g1', memberCount: 10, lastActivityAt: null, unread: false, lastScannedAt: 1 },
      g2: { id: 'g2', name: 'Removed', url: 'https://x.com/i/chat/g2', memberCount: 5, lastActivityAt: null, unread: false, lastScannedAt: 1 },
    };

    const merged = mergeScannedGroups(existing, [
      { id: 'g1', name: 'New Name', url: 'https://x.com/i/chat/g1', memberCount: 12, lastActivityAt: null, unread: true, lastScannedAt: 2 },
    ]);

    expect(merged.g1.name).toBe('New Name');
    expect(merged.g1.unavailable).toBe(false);
    expect(merged.g2.unavailable).toBe(true);
    expect(filterValidSelectedGroupIds(['g1', 'g2', 'missing'], merged)).toEqual(['g1']);
  });

  it('supports serialized updates in InMemoryStorageAdapter', async () => {
    const mem = new InMemoryStorageAdapter();
    await mem.set('count', 1);
    const updated = await mem.update<number>('count', (v) => v + 4, 0);
    expect(updated).toBe(5);
    expect(await mem.get('count', 0)).toBe(5);
  });
});
