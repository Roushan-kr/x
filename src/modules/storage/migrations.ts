import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_EXECUTION_STATE,
  DEFAULT_SETTINGS,
  STORAGE_KEYS,
} from '../../shared/constants';
import type { ExecutionState, QueueItem, UserSettings } from '../../shared/types';
import { storage, type StorageAdapter } from './index';

/**
 * Idempotent schema migration from Phase 1 (v1) to Phase 2-4 (v2).
 * Preserves all existing queue items, processedPostIds, groups, and history.
 */
export async function runStorageMigrations(
  store: StorageAdapter = storage,
): Promise<{ fromVersion: number; toVersion: number; migrated: boolean }> {
  const currentVersion = await store.get<number>(STORAGE_KEYS.SCHEMA_VERSION, 1);
  if (currentVersion >= CURRENT_SCHEMA_VERSION) {
    return { fromVersion: currentVersion, toVersion: currentVersion, migrated: false };
  }

  if (currentVersion < 2) {
    // 1. Backfill new settings fields while preserving user's Phase 1 choices
    await store.update<Partial<UserSettings>>(
      STORAGE_KEYS.SETTINGS,
      (saved) => ({
        ...DEFAULT_SETTINGS,
        ...saved,
        globalRules: {
          ...DEFAULT_SETTINGS.globalRules,
          ...(saved?.globalRules ?? {}),
        },
      }),
      {},
    );

    // 2. Backfill retry metadata on existing QueueItem records without altering statuses
    await store.update<Record<string, QueueItem>>(
      STORAGE_KEYS.QUEUE,
      (queue) => {
        const next: Record<string, QueueItem> = {};
        for (const [id, item] of Object.entries(queue ?? {})) {
          if (!item) continue;
          next[id] = {
            ...item,
            sourceMessageKey: item.sourceMessageKey ?? null,
            retry: item.retry ?? {
              attemptCount: item.retryCount ?? 0,
              lastAttemptAt: item.processedAt ?? null,
              nextRetryAt: null,
              lastError: item.error ?? null,
              errorCategory: null,
            },
          };
        }
        return next;
      },
      {},
    );

    // 3. Backfill ExecutionState checkpoint fields
    await store.update<Partial<ExecutionState>>(
      STORAGE_KEYS.EXECUTION_STATE,
      (saved) => ({
        ...DEFAULT_EXECUTION_STATE,
        ...saved,
        completedGroupIds: Array.isArray(saved?.completedGroupIds) ? saved.completedGroupIds : [],
        completionSentGroupIds: Array.isArray(saved?.completionSentGroupIds)
          ? saved.completionSentGroupIds
          : [],
      }),
      {},
    );

    await store.set(STORAGE_KEYS.SCHEMA_VERSION, 2);
  }

  return {
    fromVersion: currentVersion,
    toVersion: CURRENT_SCHEMA_VERSION,
    migrated: true,
  };
}
