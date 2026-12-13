import type {
  HistoryEntry,
  PostClassification,
  ProcessedPostRecord,
  QueueItem,
  QueueStatus,
  RetryMetadata,
  RuleEvaluationResult,
} from '../../shared/types';
import { PROCESSED_TTL_MS } from '../../shared/constants';
import { evaluateDuplicateCandidate } from '../dedup';

export interface EnqueueCandidate {
  id: string;
  postUrl: string;
  tweetId: string | null;
  handle: string | null;
  sourceGroupId: string;
  sharedBy: string | null;
  sharedAt: number | null;
  sourceMessageKey?: string | null;
  unresolved?: boolean;
  classification?: PostClassification;
  ruleEvaluation?: RuleEvaluationResult;
}

export interface EnqueueResult {
  queue: Record<string, QueueItem>;
  added: number;
  merged: number;
  skippedProcessed: number;
}

export function hashString(input: string): string {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) + hash + input.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

export function pruneProcessedPosts(
  processed: Record<string, ProcessedPostRecord>,
  now = Date.now(),
): Record<string, ProcessedPostRecord> {
  const cutoff = now - PROCESSED_TTL_MS;
  const result: Record<string, ProcessedPostRecord> = {};
  for (const [id, rec] of Object.entries(processed ?? {})) {
    if (rec && rec.processedAt >= cutoff) {
      result[id] = rec;
    }
  }
  return result;
}

export function enqueueExtractedPosts(
  currentQueue: Record<string, QueueItem>,
  candidates: EnqueueCandidate[],
  processedPosts: Record<string, ProcessedPostRecord>,
  options: { redoReposted?: boolean; now?: number; history?: HistoryEntry[] } = {},
): EnqueueResult {
  const now = options.now ?? Date.now();
  const nextQueue: Record<string, QueueItem> = { ...currentQueue };
  let added = 0;
  let merged = 0;
  let skippedProcessed = 0;

  for (const candidate of candidates) {
    const decision = evaluateDuplicateCandidate(
      {
        rawUrl: candidate.postUrl,
        tweetId: candidate.tweetId,
        handle: candidate.handle,
        sourceGroupId: candidate.sourceGroupId,
        messageKey: candidate.sourceMessageKey ?? String(candidate.sharedAt ?? now),
        sharedAt: candidate.sharedAt,
        unresolved: candidate.unresolved,
      },
      {
        queue: nextQueue,
        processedPosts,
        history: options.history ?? [],
        redoReposted: Boolean(options.redoReposted),
      },
    );

    if (decision.action === 'MERGE_SOURCE_GROUP') {
      const existing = decision.existingItem;
      if (!existing.sourceGroupIds.includes(candidate.sourceGroupId)) {
        nextQueue[decision.key] = {
          ...existing,
          sourceGroupIds: [...existing.sourceGroupIds, candidate.sourceGroupId],
        };
        merged += 1;
      }
      if (!existing.handle && candidate.handle) {
        nextQueue[decision.key] = {
          ...nextQueue[decision.key],
          handle: candidate.handle,
          postUrl: candidate.postUrl,
        };
      }
      continue;
    }

    if (decision.action === 'SKIP_ALREADY_PROCESSED') {
      skippedProcessed += 1;
      continue;
    }

    const excludedByRule = candidate.ruleEvaluation && !candidate.ruleEvaluation.included;
    const initialStatus: QueueStatus = candidate.unresolved
      ? 'NEEDS_ATTENTION'
      : excludedByRule
        ? 'SKIPPED'
        : 'PENDING';

    nextQueue[decision.key] = {
      id: decision.key,
      postUrl: decision.canonicalUrl,
      tweetId: decision.tweetId,
      handle: decision.handle,
      sourceGroupId: candidate.sourceGroupId,
      sourceGroupIds: [candidate.sourceGroupId],
      sharedBy: candidate.sharedBy,
      sharedAt: candidate.sharedAt,
      sourceMessageKey: candidate.sourceMessageKey ?? null,
      status: initialStatus,
      createdAt: now,
      processedAt: excludedByRule ? now : null,
      retryCount: 0,
      retry: {
        attemptCount: 0,
        lastAttemptAt: null,
        nextRetryAt: null,
        lastError: candidate.unresolved ? 'Shortlink could not be resolved automatically.' : null,
        errorCategory: candidate.unresolved ? 'PERMANENT_UNAVAILABLE' : null,
      },
      error: candidate.unresolved
        ? 'Shortlink could not be resolved automatically.'
        : excludedByRule
          ? candidate.ruleEvaluation!.reasons.join('; ')
          : null,
      errorCode: candidate.unresolved
        ? 'shortlink-unresolved'
        : excludedByRule
          ? candidate.ruleEvaluation!.matchedRule
          : null,
      classification: candidate.classification,
      ruleEvaluation: candidate.ruleEvaluation,
    };
    added += 1;
  }

  return { queue: nextQueue, added, merged, skippedProcessed };
}

export function sortQueueItems(
  queue: Record<string, QueueItem>,
  groupOrder: string[] = [],
): QueueItem[] {
  const rankOf = (groupId: string): number => {
    const idx = groupOrder.indexOf(groupId);
    return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
  };

  return Object.values(queue).sort((a, b) => {
    const rankA = rankOf(a.sourceGroupId);
    const rankB = rankOf(b.sourceGroupId);
    if (rankA !== rankB) return rankA - rankB;

    const sharedA = a.sharedAt ?? Number.MAX_SAFE_INTEGER;
    const sharedB = b.sharedAt ?? Number.MAX_SAFE_INTEGER;
    if (sharedA !== sharedB) return sharedA - sharedB;

    return a.createdAt - b.createdAt;
  });
}

export function nextPendingItem(
  queue: Record<string, QueueItem>,
  groupOrder: string[] = [],
  now = Date.now(),
): QueueItem | null {
  const sorted = sortQueueItems(queue, groupOrder);
  return (
    sorted.find(
      (item) =>
        item.status === 'PENDING' &&
        (item.retry?.nextRetryAt == null || item.retry.nextRetryAt <= now),
    ) ?? null
  );
}

export function nextRetryWaitMs(
  queue: Record<string, QueueItem>,
  now = Date.now(),
): number | null {
  let soonest: number | null = null;
  for (const item of Object.values(queue)) {
    if (item.status === 'PENDING' && item.retry?.nextRetryAt != null && item.retry.nextRetryAt > now) {
      const wait = item.retry.nextRetryAt - now;
      if (soonest === null || wait < soonest) soonest = wait;
    }
  }
  return soonest;
}

export function transitionQueueItem(
  item: QueueItem,
  nextStatus: QueueStatus,
  options: {
    error?: string | null;
    errorCode?: string | null;
    now?: number;
    incrementRetry?: boolean;
    retry?: RetryMetadata;
  } = {},
): QueueItem {
  const now = options.now ?? Date.now();
  const isTerminalOrProcessed =
    nextStatus === 'COMPLETED' ||
    nextStatus === 'FAILED' ||
    nextStatus === 'NEEDS_ATTENTION' ||
    nextStatus === 'SKIPPED';

  return {
    ...item,
    status: nextStatus,
    processedAt: isTerminalOrProcessed ? now : nextStatus === 'PENDING' ? null : item.processedAt,
    retryCount: options.incrementRetry ? item.retryCount + 1 : item.retryCount,
    retry: options.retry ?? item.retry,
    error: options.error !== undefined ? options.error : nextStatus === 'COMPLETED' || nextStatus === 'PENDING' ? null : item.error,
    errorCode:
      options.errorCode !== undefined
        ? options.errorCode
        : nextStatus === 'COMPLETED' || nextStatus === 'PENDING'
          ? null
          : item.errorCode,
  };
}

export interface QueueCounts {
  total: number;
  pending: number;
  processing: number;
  completed: number;
  failed: number;
  needsAttention: number;
  skipped: number;
}

export function getQueueCounts(queue: Record<string, QueueItem>): QueueCounts {
  const counts: QueueCounts = {
    total: 0,
    pending: 0,
    processing: 0,
    completed: 0,
    failed: 0,
    needsAttention: 0,
    skipped: 0,
  };

  for (const item of Object.values(queue)) {
    counts.total += 1;
    switch (item.status) {
      case 'PENDING':
        counts.pending += 1;
        break;
      case 'PROCESSING':
        counts.processing += 1;
        break;
      case 'COMPLETED':
        counts.completed += 1;
        break;
      case 'FAILED':
        counts.failed += 1;
        break;
      case 'NEEDS_ATTENTION':
        counts.needsAttention += 1;
        break;
      case 'SKIPPED':
        counts.skipped += 1;
        break;
    }
  }
  return counts;
}

export function getGroupCompletion(
  queue: Record<string, QueueItem>,
  groupId: string,
): { total: number; completed: number; skipped: number; remaining: number; allHandled: boolean } {
  const items = Object.values(queue).filter((item) => item.sourceGroupIds.includes(groupId));
  let completed = 0;
  let skipped = 0;

  for (const item of items) {
    if (item.status === 'COMPLETED') completed += 1;
    else if (item.status === 'SKIPPED') skipped += 1;
  }

  const remaining = items.length - completed - skipped;
  return {
    total: items.length,
    completed,
    skipped,
    remaining,
    allHandled: items.length > 0 && remaining === 0,
  };
}

export function renderCompletionTemplate(
  template: string,
  vars: { count: number; group: string; date?: string },
): string {
  const dateStr =
    vars.date ??
    new Date().toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
    });

  return template.replace(/\{(count|group|date)\}/g, (_match, key: string) => {
    if (key === 'count') return String(vars.count);
    if (key === 'group') return vars.group;
    if (key === 'date') return dateStr;
    return '';
  });
}
