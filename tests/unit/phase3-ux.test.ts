import { describe, expect, it } from 'vitest';
import {
  createDefaultGroupConfig,
  resolveGroupSettings,
  validateGroupConfig,
} from '../../src/modules/groups/config';
import {
  clearExecutionHistory,
  queryExecutionSessions,
  queryHistoryEntries,
} from '../../src/modules/history';
import { validateAndNormalizeSettings } from '../../src/modules/settings';
import { InMemoryStorageAdapter } from '../../src/modules/storage';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../../src/shared/constants';
import type { ExecutionSession, HistoryEntry } from '../../src/shared/types';

describe('Phase 3 — User Experience', () => {
  it('filters execution history and sessions and preserves processed registry on clear', async () => {
    const mem = new InMemoryStorageAdapter();
    const entries: HistoryEntry[] = [
      { id: '1', sessionId: 's1', tweetId: '101', postUrl: 'https://x.com/a/status/101', groupId: 'g1', status: 'COMPLETED', timestamp: 1000 },
      { id: '2', sessionId: 's1', tweetId: '102', postUrl: 'https://x.com/b/status/102', groupId: 'g2', status: 'FAILED', timestamp: 2000, message: 'Timed out' },
    ];
    const sessions: ExecutionSession[] = [
      { sessionId: 's1', startedAt: 900, endedAt: 2500, status: 'completed', groupIds: ['g1', 'g2'], totalProcessed: 2, completedCount: 1, failedCount: 1, skippedCount: 0, needsAttentionCount: 0, error: null },
    ];

    await mem.set(STORAGE_KEYS.HISTORY, entries);
    await mem.set(STORAGE_KEYS.SESSIONS, sessions);
    await mem.set(STORAGE_KEYS.PROCESSED_POST_IDS, { '101': { tweetId: '101', status: 'COMPLETED', processedAt: 1000 } });

    expect(queryHistoryEntries(entries, { search: 'timed out' })).toHaveLength(1);
    expect(queryHistoryEntries(entries, { groupId: 'g1', status: 'COMPLETED' })).toHaveLength(1);
    expect(queryExecutionSessions(sessions, { groupId: 'g2' })).toHaveLength(1);

    await clearExecutionHistory(mem, { clearProcessedRegistry: false });
    expect(await mem.get(STORAGE_KEYS.HISTORY, [])).toEqual([]);
    expect(await mem.get(STORAGE_KEYS.SESSIONS, [])).toEqual([]);
    expect(await mem.get(STORAGE_KEYS.PROCESSED_POST_IDS, {})).toHaveProperty('101');
  });

  it('inherits global settings and validates per-group overrides', () => {
    const base = createDefaultGroupConfig('g1');
    const resolvedDefault = resolveGroupSettings(DEFAULT_SETTINGS, base);
    expect(resolvedDefault.completionTemplate).toBe(DEFAULT_SETTINGS.completionTemplate);
    expect(resolvedDefault.enabled).toBe(true);

    const invalid = validateGroupConfig({ ...base, maxPostsPerRun: 5000 });
    expect(invalid.valid).toBe(false);

    const custom = validateGroupConfig({ ...base, maxPostsPerRun: 10, completionTemplate: 'Done {count}!' });
    expect(custom.valid).toBe(true);
    const resolvedCustom = resolveGroupSettings(DEFAULT_SETTINGS, custom.normalized);
    expect(resolvedCustom.maxPostsPerRun).toBe(10);
    expect(resolvedCustom.completionTemplate).toBe('Done {count}!');
  });

  it('validates and clamps advanced settings safely', () => {
    const validated = validateAndNormalizeSettings({
      maxRetryAttempts: 99,
      initialRetryDelayMs: 100,
      maxRetryDelayMs: 50,
      fallbackHours: 0,
      delayLevel: 9 as never,
    });

    expect(validated.maxRetryAttempts).toBe(10);
    expect(validated.initialRetryDelayMs).toBe(1000);
    expect(validated.maxRetryDelayMs).toBe(1000);
    expect(validated.fallbackHours).toBe(1);
    expect(validated.delayLevel).toBe(5);
  });
});
