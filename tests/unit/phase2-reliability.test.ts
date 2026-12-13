import { describe, expect, it } from 'vitest';
import { evaluateDuplicateCandidate } from '../../src/modules/dedup';
import {
  DiagnosticsLogger,
  exportLogsAsCsv,
  exportLogsAsJson,
  filterLogs,
} from '../../src/modules/diagnostics';
import {
  categorizeError,
  computeBackoffDelay,
  evaluateRetry,
} from '../../src/modules/retry';
import { InMemoryStorageAdapter } from '../../src/modules/storage';
import { runStorageMigrations } from '../../src/modules/storage/migrations';
import { CURRENT_SCHEMA_VERSION, STORAGE_KEYS } from '../../src/shared/constants';
import type { QueueItem } from '../../src/shared/types';

describe('Phase 2 — Reliability', () => {
  it('computes exponential backoff with jitter capped at maxRetryDelayMs', () => {
    const policy = { maxRetryAttempts: 3, initialRetryDelayMs: 5000, maxRetryDelayMs: 15000 };
    expect(computeBackoffDelay(1, policy, () => 0.5)).toBe(5000);
    expect(computeBackoffDelay(2, policy, () => 0.5)).toBe(10000);
    expect(computeBackoffDelay(3, policy, () => 0.5)).toBe(15000);
    expect(computeBackoffDelay(1, policy, () => 0)).toBe(4000);
    expect(computeBackoffDelay(1, policy, () => 1)).toBe(6000);
  });

  it('distinguishes retryable, permanent, auth, and uncertain DOM errors', () => {
    expect(categorizeError('unavailable', 'Post deleted')).toBe('PERMANENT_UNAVAILABLE');
    expect(categorizeError('login', 'Login required')).toBe('AUTH_REQUIRED');
    expect(categorizeError('429', 'Rate limit exceeded')).toBe('RATE_LIMIT');
    expect(categorizeError('repost-unconfirmed', 'Did not confirm')).toBe('DOM_UNCERTAIN');
    expect(categorizeError('timeout', 'Timed out')).toBe('TRANSIENT_NETWORK');

    const policy = { maxRetryAttempts: 2, initialRetryDelayMs: 2000, maxRetryDelayMs: 10000 };

    // Transient network error -> retryable
    const netEval = evaluateRetry(undefined, { code: 'timeout', message: 'Timed out' }, policy, { now: 1000 });
    expect(netEval.shouldRetry).toBe(true);
    expect(netEval.nextRetryMetadata.attemptCount).toBe(1);
    expect(netEval.nextRetryMetadata.nextRetryAt).toBeGreaterThan(1000);

    // Uncertain DOM error -> never blindly auto-retried
    const domEval = evaluateRetry(undefined, { code: 'repost-unconfirmed', message: 'Uncertain' }, policy);
    expect(domEval.shouldRetry).toBe(false);
    expect(domEval.requiresVerificationFirst).toBe(true);

    // Exhausted retries -> stops retrying
    const exhausted = evaluateRetry(
      { attemptCount: 2, lastAttemptAt: 1000, nextRetryAt: null, lastError: 'x', errorCategory: 'TRANSIENT_NETWORK' },
      { code: 'timeout', message: 'Timed out again' },
      policy,
    );
    expect(exhausted.shouldRetry).toBe(false);
  });

  it('deduplicates across queue, processed registry, history, and multiple groups', () => {
    const existingItem: QueueItem = {
      id: '11111',
      postUrl: 'https://x.com/a/status/11111',
      tweetId: '11111',
      handle: 'a',
      sourceGroupId: 'g1',
      sourceGroupIds: ['g1'],
      sharedBy: null,
      sharedAt: 1000,
      sourceMessageKey: 'm1',
      status: 'PENDING',
      createdAt: 1000,
      processedAt: null,
      retryCount: 0,
      error: null,
      errorCode: null,
    };

    const mergeRes = evaluateDuplicateCandidate(
      { rawUrl: 'https://twitter.com/a/status/11111', sourceGroupId: 'g2', messageKey: 'm2', sharedAt: 2000 },
      { queue: { '11111': existingItem }, processedPosts: {}, history: [], redoReposted: false },
    );
    expect(mergeRes.action).toBe('MERGE_SOURCE_GROUP');

    const histRes = evaluateDuplicateCandidate(
      { rawUrl: 'https://x.com/b/status/22222', sourceGroupId: 'g1', messageKey: 'm3', sharedAt: 3000 },
      {
        queue: {},
        processedPosts: {},
        history: [{ id: 'h1', tweetId: '22222', postUrl: 'https://x.com/b/status/22222', groupId: 'g1', status: 'COMPLETED', timestamp: 100 }],
        redoReposted: false,
      },
    );
    expect(histRes.action).toBe('SKIP_ALREADY_PROCESSED');
  });

  it('sanitizes, filters, bounds, and exports structured diagnostic logs', async () => {
    const mem = new InMemoryStorageAdapter();
    const logger = new DiagnosticsLogger(mem);

    await logger.log(
      {
        level: 'INFO',
        operation: 'repost_item',
        sessionId: 'sess-1',
        groupId: 'g1',
        message: 'Reposted ok',
        metadata: { token: 'secret', cookie: 'abc', count: 1 },
      },
      { minLevel: 'INFO', maxEntries: 50 },
    );

    await logger.log(
      {
        level: 'ERROR',
        operation: 'repost_item',
        sessionId: 'sess-1',
        errorCategory: 'RATE_LIMIT',
        message: 'Hit 429',
      },
      { minLevel: 'INFO', maxEntries: 50 },
    );

    const all = await logger.getLogs();
    expect(all).toHaveLength(2);
    expect(all[0].metadata).toEqual({ count: 1 });

    const errors = filterLogs(all, { level: 'ERROR', errorCategory: 'RATE_LIMIT' });
    expect(errors).toHaveLength(1);

    const json = JSON.parse(exportLogsAsJson(all));
    expect(json.count).toBe(2);

    const csv = exportLogsAsCsv(all);
    expect(csv).toContain('sessionId,queueItemId,groupId,operation,errorCategory,message');
    expect(csv).toContain('RATE_LIMIT');
  });

  it('runs idempotent storage migrations preserving existing Phase 1 data', async () => {
    const mem = new InMemoryStorageAdapter();
    await mem.set(STORAGE_KEYS.SETTINGS, { fallbackHours: 48, dataSaverEnabled: false });
    await mem.set(STORAGE_KEYS.QUEUE, {
      '123': {
        id: '123',
        postUrl: 'https://x.com/u/status/123',
        tweetId: '123',
        handle: 'u',
        sourceGroupId: 'g1',
        sourceGroupIds: ['g1'],
        sharedBy: null,
        sharedAt: 1000,
        sourceMessageKey: null,
        status: 'COMPLETED',
        createdAt: 1000,
        processedAt: 2000,
        retryCount: 1,
        error: null,
        errorCode: null,
      },
    });

    const firstRun = await runStorageMigrations(mem);
    expect(firstRun.migrated).toBe(true);
    expect(firstRun.toVersion).toBe(CURRENT_SCHEMA_VERSION);

    const settings = await mem.get<Record<string, unknown>>(STORAGE_KEYS.SETTINGS, {});
    expect(settings.fallbackHours).toBe(48);
    expect(settings.dataSaverEnabled).toBe(false);
    expect(settings.maxRetryAttempts).toBe(3);

    const queue = await mem.get<Record<string, QueueItem>>(STORAGE_KEYS.QUEUE, {});
    expect(queue['123'].status).toBe('COMPLETED');
    expect(queue['123'].retry?.attemptCount).toBe(1);

    const secondRun = await runStorageMigrations(mem);
    expect(secondRun.migrated).toBe(false);
  });
});
