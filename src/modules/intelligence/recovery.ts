import type {
  ErrorCategory,
  ExecutionStage,
  HistoryEntry,
  ProcessedPostRecord,
  QueueItem,
} from '../../shared/types';

export type RecoveryOutcome =
  | 'CONFIRMED_COMPLETED'
  | 'SAFE_TO_RETRY'
  | 'NEEDS_ATTENTION'
  | 'PERMANENTLY_FAILED'
  | 'STATE_UNCERTAIN';

export interface RecoveryDecision {
  outcome: RecoveryOutcome;
  targetStatus: QueueItem['status'];
  reason: string;
}

export interface RecoveryContext {
  item: QueueItem;
  lastStage?: ExecutionStage;
  actualRepostStateOnX?: 'reposted' | 'not-reposted' | 'unavailable' | 'unknown';
  processedRecord?: ProcessedPostRecord | null;
  historyEntries?: HistoryEntry[];
  maxRetryAttempts: number;
}

/**
 * Determines precise recovery action for an item using persisted checkpoints,
 * observable X post state, retry metadata, and execution history.
 * Uncertain states always map to NEEDS_ATTENTION rather than repeating actions.
 */
export function decideRecoveryAction(ctx: RecoveryContext): RecoveryDecision {
  const { item, actualRepostStateOnX, processedRecord, maxRetryAttempts } = ctx;

  if (item.status === 'COMPLETED' || processedRecord?.status === 'COMPLETED') {
    return {
      outcome: 'CONFIRMED_COMPLETED',
      targetStatus: 'COMPLETED',
      reason: 'Item is already confirmed completed in queue or processed registry.',
    };
  }

  if (actualRepostStateOnX === 'reposted') {
    return {
      outcome: 'CONFIRMED_COMPLETED',
      targetStatus: 'COMPLETED',
      reason: 'Live X post state confirms the post is already reposted.',
    };
  }

  if (actualRepostStateOnX === 'unavailable' || processedRecord?.status === 'UNAVAILABLE') {
    return {
      outcome: 'PERMANENTLY_FAILED',
      targetStatus: 'NEEDS_ATTENTION',
      reason: 'Post is unavailable or deleted on X.',
    };
  }

  const category: ErrorCategory | null = item.retry?.errorCategory ?? null;
  if (category === 'PERMANENT_UNAVAILABLE' || category === 'AUTH_REQUIRED') {
    return {
      outcome: 'PERMANENTLY_FAILED',
      targetStatus: 'NEEDS_ATTENTION',
      reason: `Non-retryable error category (${category}).`,
    };
  }

  if (
    item.interruptedRecovery &&
    (ctx.lastStage === 'performing_repost' || actualRepostStateOnX === 'unknown' || actualRepostStateOnX == null)
  ) {
    if (actualRepostStateOnX === 'not-reposted') {
      return {
        outcome: 'SAFE_TO_RETRY',
        targetStatus: 'PENDING',
        reason: 'Post state verified as not-reposted after interruption; safe to retry.',
      };
    }
    return {
      outcome: 'STATE_UNCERTAIN',
      targetStatus: 'NEEDS_ATTENTION',
      reason: 'Interrupted during repost and actual X state could not be confirmed.',
    };
  }

  const attempts = item.retry?.attemptCount ?? item.retryCount;
  if (attempts >= maxRetryAttempts) {
    return {
      outcome: 'PERMANENTLY_FAILED',
      targetStatus: 'FAILED',
      reason: `Maximum retry attempts (${maxRetryAttempts}) reached.`,
    };
  }

  if (category === 'DOM_UNCERTAIN' || actualRepostStateOnX === 'unknown') {
    return {
      outcome: 'NEEDS_ATTENTION',
      targetStatus: 'NEEDS_ATTENTION',
      reason: 'DOM state is uncertain; manual inspection required before acting.',
    };
  }

  return {
    outcome: 'SAFE_TO_RETRY',
    targetStatus: 'PENDING',
    reason: 'Transient failure within retry budget; safe to retry.',
  };
}
