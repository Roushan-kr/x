import type { HistoryEntry, ProcessedPostRecord, QueueItem } from '../../shared/types';
import { hashString } from '../queue';
import { parsePostUrl } from '../repost/link-parser';

export interface DedupCandidateInput {
  rawUrl: string;
  tweetId?: string | null;
  handle?: string | null;
  sourceGroupId: string;
  messageKey: string;
  sharedAt: number | null;
  unresolved?: boolean;
}

export interface DedupContext {
  queue: Record<string, QueueItem>;
  processedPosts: Record<string, ProcessedPostRecord>;
  history: HistoryEntry[];
  redoReposted: boolean;
}

export type DedupDecision =
  | { action: 'ADD_NEW'; key: string; canonicalUrl: string; tweetId: string | null; handle: string | null }
  | { action: 'MERGE_SOURCE_GROUP'; key: string; existingItem: QueueItem }
  | { action: 'SKIP_ALREADY_PROCESSED'; key: string; reason: string };

/**
 * Centralized duplicate detector across queue, processed-post registry,
 * history, multiple selected groups, and repeated scans.
 */
export function evaluateDuplicateCandidate(
  input: DedupCandidateInput,
  ctx: DedupContext,
): DedupDecision {
  const parsed = input.tweetId
    ? { tweetId: input.tweetId, canonicalUrl: input.rawUrl, handleDisplay: input.handle ?? null }
    : parsePostUrl(input.rawUrl);

  const tweetId = parsed?.tweetId ?? null;
  const canonicalUrl = parsed?.canonicalUrl ?? input.rawUrl;
  const handle = parsed?.handleDisplay ?? input.handle ?? null;

  const key = tweetId
    ? tweetId
    : `u:${hashString(`${input.sourceGroupId}|${input.messageKey}|${canonicalUrl}`)}`;

  const existing = ctx.queue[key];
  if (existing) {
    return {
      action: 'MERGE_SOURCE_GROUP',
      key,
      existingItem: existing,
    };
  }

  if (tweetId) {
    const processed = ctx.processedPosts[tweetId];
    if (processed?.status === 'UNAVAILABLE') {
      return {
        action: 'SKIP_ALREADY_PROCESSED',
        key,
        reason: 'Post previously marked unavailable.',
      };
    }
    if (processed?.status === 'COMPLETED' && !ctx.redoReposted) {
      return {
        action: 'SKIP_ALREADY_PROCESSED',
        key,
        reason: 'Post already completed in processed registry.',
      };
    }

    if (!ctx.redoReposted) {
      const completedInHistory = ctx.history.some(
        (h) => h.tweetId === tweetId && h.status === 'COMPLETED',
      );
      if (completedInHistory) {
        return {
          action: 'SKIP_ALREADY_PROCESSED',
          key,
          reason: 'Post already completed in execution history.',
        };
      }
    }
  }

  return {
    action: 'ADD_NEW',
    key,
    canonicalUrl,
    tweetId,
    handle,
  };
}
