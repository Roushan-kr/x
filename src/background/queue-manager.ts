import {
  HISTORY_MAX_ENTRIES,
  STORAGE_KEYS,
  TCO_CACHE_TTL_MS,
} from '../shared/constants';
import type {
  ErrorCategory,
  HistoryEntry,
  ProcessedPostRecord,
  ProcessingRuleSet,
  QueueItem,
  QueueStatus,
  RetryMetadata,
  UserSettings,
} from '../shared/types';
import { classifyPost } from '../modules/intelligence/classifier';
import { evaluateProcessingRules } from '../modules/intelligence/rules';
import {
  enqueueExtractedPosts,
  hashString,
  pruneProcessedPosts,
  transitionQueueItem,
  type EnqueueCandidate,
  type EnqueueResult,
} from '../modules/queue';
import { parsePostUrl, parseTcoHtmlRedirect, type ParsedPostLink } from '../modules/repost/link-parser';
import { storage, type StorageAdapter } from '../modules/storage';

interface TcoCacheEntry {
  resolvedUrl: string;
  at: number;
}

export class QueueManager {
  constructor(private readonly store: StorageAdapter = storage) {}

  async getQueue(): Promise<Record<string, QueueItem>> {
    return this.store.get<Record<string, QueueItem>>(STORAGE_KEYS.QUEUE, {});
  }

  async getProcessedPosts(): Promise<Record<string, ProcessedPostRecord>> {
    return this.store.get<Record<string, ProcessedPostRecord>>(STORAGE_KEYS.PROCESSED_POST_IDS, {});
  }

  async resolveShortlinks(urls: string[]): Promise<Map<string, ParsedPostLink | null>> {
    const unique = Array.from(new Set(urls));
    const results = new Map<string, ParsedPostLink | null>();
    if (unique.length === 0) return results;

    const now = Date.now();
    const rawCache = await this.store.get<Record<string, TcoCacheEntry>>(STORAGE_KEYS.TCO_CACHE, {});
    const cache: Record<string, TcoCacheEntry> = {};
    for (const [k, v] of Object.entries(rawCache)) {
      if (v && now - v.at < TCO_CACHE_TTL_MS) {
        cache[k] = v;
      }
    }

    const toFetch: string[] = [];
    for (const url of unique) {
      const cached = cache[url];
      if (cached) {
        results.set(url, parsePostUrl(cached.resolvedUrl));
      } else {
        toFetch.push(url);
      }
    }

    for (const url of toFetch) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(url, {
          method: 'GET',
          redirect: 'follow',
          credentials: 'omit',
          signal: controller.signal,
        });
        let finalUrl = res.url || '';
        if (!finalUrl || /^https?:\/\/(?:www\.)?t\.co\//i.test(finalUrl)) {
          const html = await res.text();
          finalUrl = parseTcoHtmlRedirect(html) ?? '';
        }
        const parsed = parsePostUrl(finalUrl);
        results.set(url, parsed);
        if (finalUrl) {
          cache[url] = { resolvedUrl: finalUrl, at: Date.now() };
        }
      } catch {
        results.set(url, null);
      } finally {
        clearTimeout(timer);
      }
    }

    await this.store.set(STORAGE_KEYS.TCO_CACHE, cache);
    return results;
  }

  async enqueueGroupExtraction(
    groupId: string,
    extracted: {
      posts: Array<{ link: ParsedPostLink; messageKey: string; sharedAt: number | null }>;
      shortlinks: Array<{ shortlink: { url: string }; messageKey: string; sharedAt: number | null }>;
    },
    settings: UserSettings,
    options: { rules?: ProcessingRuleSet; maxPostsPerRun?: number | null } = {},
  ): Promise<EnqueueResult> {
    const resolvedMap = await this.resolveShortlinks(extracted.shortlinks.map((s) => s.shortlink.url));
    const rules = options.rules ?? settings.globalRules;
    const candidates: EnqueueCandidate[] = [];

    const addCandidate = (c: EnqueueCandidate) => {
      const classification = classifyPost({
        postUrl: c.postUrl,
        tweetId: c.tweetId,
        handle: c.handle,
      });
      const ruleEvaluation = evaluateProcessingRules({ classification }, rules);
      candidates.push({ ...c, classification, ruleEvaluation });
    };

    for (const item of extracted.posts) {
      addCandidate({
        id: item.link.tweetId,
        postUrl: item.link.canonicalUrl,
        tweetId: item.link.tweetId,
        handle: item.link.handleDisplay,
        sourceGroupId: groupId,
        sharedBy: null,
        sharedAt: item.sharedAt,
        sourceMessageKey: item.messageKey,
      });
    }

    for (const item of extracted.shortlinks) {
      const resolved = resolvedMap.get(item.shortlink.url);
      if (resolved) {
        addCandidate({
          id: resolved.tweetId,
          postUrl: resolved.canonicalUrl,
          tweetId: resolved.tweetId,
          handle: resolved.handleDisplay,
          sourceGroupId: groupId,
          sharedBy: null,
          sharedAt: item.sharedAt,
          sourceMessageKey: item.messageKey,
        });
      } else {
        addCandidate({
          id: `u:${hashString(`${groupId}|${item.messageKey}|${item.shortlink.url}`)}`,
          postUrl: item.shortlink.url,
          tweetId: null,
          handle: null,
          sourceGroupId: groupId,
          sharedBy: null,
          sharedAt: item.sharedAt,
          sourceMessageKey: item.messageKey,
          unresolved: true,
        });
      }
    }

    const boundedCandidates =
      options.maxPostsPerRun != null && options.maxPostsPerRun > 0
        ? candidates.slice(0, options.maxPostsPerRun)
        : candidates;

    const processed = pruneProcessedPosts(await this.getProcessedPosts());
    await this.store.set(STORAGE_KEYS.PROCESSED_POST_IDS, processed);
    const history = await this.store.get<HistoryEntry[]>(STORAGE_KEYS.HISTORY, []);

    let result: EnqueueResult = { queue: {}, added: 0, merged: 0, skippedProcessed: 0 };
    await this.store.update<Record<string, QueueItem>>(
      STORAGE_KEYS.QUEUE,
      (curr) => {
        result = enqueueExtractedPosts(curr, boundedCandidates, processed, {
          redoReposted: settings.redoReposted,
          history,
        });
        return result.queue;
      },
      {},
    );

    return result;
  }

  async updateItemStatus(
    itemId: string,
    status: QueueStatus,
    options: {
      error?: string | null;
      errorCode?: string | null;
      errorCategory?: ErrorCategory | null;
      incrementRetry?: boolean;
      retry?: RetryMetadata;
      sessionId?: string | null;
    } = {},
  ): Promise<QueueItem | null> {
    let updatedItem: QueueItem | null = null;

    await this.store.update<Record<string, QueueItem>>(
      STORAGE_KEYS.QUEUE,
      (curr) => {
        const existing = curr[itemId];
        if (!existing) return curr;
        updatedItem = transitionQueueItem(existing, status, options);
        if (status === 'COMPLETED' || status === 'SKIPPED') {
          delete updatedItem.interruptedRecovery;
        }
        return { ...curr, [itemId]: updatedItem };
      },
      {},
    );

    if (updatedItem) {
      const item = updatedItem as QueueItem;
      if (item.tweetId && (status === 'COMPLETED' || options.errorCode === 'unavailable')) {
        await this.store.update<Record<string, ProcessedPostRecord>>(
          STORAGE_KEYS.PROCESSED_POST_IDS,
          (curr) => ({
            ...curr,
            [item.tweetId!]: {
              tweetId: item.tweetId!,
              status: options.errorCode === 'unavailable' ? 'UNAVAILABLE' : 'COMPLETED',
              processedAt: Date.now(),
            },
          }),
          {},
        );
      }

      if (status === 'COMPLETED' || status === 'FAILED' || status === 'NEEDS_ATTENTION' || status === 'SKIPPED') {
        await this.appendHistory({
          id: `${item.id}-${Date.now()}`,
          sessionId: options.sessionId ?? null,
          tweetId: item.tweetId,
          postUrl: item.postUrl,
          groupId: item.sourceGroupId,
          status,
          timestamp: Date.now(),
          errorCategory: options.errorCategory ?? null,
          message: options.error ?? undefined,
        });
      }
    }

    return updatedItem;
  }

  async resetInterruptedItems(): Promise<number> {
    let count = 0;
    await this.store.update<Record<string, QueueItem>>(
      STORAGE_KEYS.QUEUE,
      (curr) => {
        const next: Record<string, QueueItem> = {};
        for (const [id, item] of Object.entries(curr)) {
          if (item.status === 'PROCESSING') {
            next[id] = {
              ...transitionQueueItem(item, 'PENDING'),
              interruptedRecovery: true,
            };
            count += 1;
          } else {
            next[id] = item;
          }
        }
        return next;
      },
      {},
    );
    return count;
  }

  async clearQueue(): Promise<void> {
    await this.store.set(STORAGE_KEYS.QUEUE, {});
  }

  private async appendHistory(entry: HistoryEntry): Promise<void> {
    await this.store.update<HistoryEntry[]>(
      STORAGE_KEYS.HISTORY,
      (curr) => [...curr, entry].slice(-HISTORY_MAX_ENTRIES),
      [],
    );
  }
}
