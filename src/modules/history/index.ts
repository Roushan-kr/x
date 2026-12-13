import { STORAGE_KEYS } from '../../shared/constants';
import type { ExecutionSession, HistoryEntry, QueueStatus } from '../../shared/types';
import { storage, type StorageAdapter } from '../storage';

export interface HistoryQueryFilter {
  search?: string;
  status?: QueueStatus | 'ALL';
  groupId?: string;
  sessionId?: string;
  fromTs?: number;
  toTs?: number;
}

export function queryHistoryEntries(
  entries: HistoryEntry[],
  filter: HistoryQueryFilter = {},
): HistoryEntry[] {
  const q = (filter.search ?? '').trim().toLowerCase();

  return entries
    .filter((entry) => {
      if (filter.status && filter.status !== 'ALL' && entry.status !== filter.status) return false;
      if (filter.groupId && entry.groupId !== filter.groupId) return false;
      if (filter.sessionId && entry.sessionId !== filter.sessionId) return false;
      if (filter.fromTs != null && entry.timestamp < filter.fromTs) return false;
      if (filter.toTs != null && entry.timestamp > filter.toTs) return false;
      if (q) {
        const hay = `${entry.postUrl} ${entry.tweetId ?? ''} ${entry.message ?? ''} ${entry.groupId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => b.timestamp - a.timestamp);
}

export function queryExecutionSessions(
  sessions: ExecutionSession[],
  filter: { status?: ExecutionSession['status'] | 'ALL'; groupId?: string; search?: string } = {},
): ExecutionSession[] {
  const q = (filter.search ?? '').trim().toLowerCase();

  return sessions
    .filter((s) => {
      if (filter.status && filter.status !== 'ALL' && s.status !== filter.status) return false;
      if (filter.groupId && !s.groupIds.includes(filter.groupId)) return false;
      if (q) {
        const hay = `${s.sessionId} ${s.error ?? ''} ${s.groupIds.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => b.startedAt - a.startedAt);
}

/**
 * Clears execution history & sessions.
 * Does NOT remove canonical processedPostIds unless clearProcessedRegistry is explicitly true.
 */
export async function clearExecutionHistory(
  store: StorageAdapter = storage,
  options: { clearProcessedRegistry?: boolean } = {},
): Promise<void> {
  await store.set(STORAGE_KEYS.HISTORY, []);
  await store.set(STORAGE_KEYS.SESSIONS, []);
  if (options.clearProcessedRegistry) {
    await store.set(STORAGE_KEYS.PROCESSED_POST_IDS, {});
  }
}
