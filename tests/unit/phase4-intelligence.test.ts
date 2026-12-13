import { describe, expect, it } from 'vitest';
import { classifyPost } from '../../src/modules/intelligence/classifier';
import {
  DEFAULT_PACING_LIMITS,
  nextPacingOnRateLimit,
  nextPacingOnSuccess,
} from '../../src/modules/intelligence/pacing';
import { decideRecoveryAction } from '../../src/modules/intelligence/recovery';
import { evaluateProcessingRules } from '../../src/modules/intelligence/rules';
import { DEFAULT_GLOBAL_RULES, DEFAULT_PACING_STATE } from '../../src/shared/constants';
import type { QueueItem } from '../../src/shared/types';

function makeQueueItem(overrides: Partial<QueueItem> = {}): QueueItem {
  return {
    id: '11111',
    postUrl: 'https://x.com/alice/status/11111',
    tweetId: '11111',
    handle: 'alice',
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
    ...overrides,
  };
}

describe('Phase 4 — Intelligence', () => {
  it('classifies posts deterministically with explainable reasons', () => {
    expect(
      classifyPost({ postUrl: 'https://x.com/a/status/12345', tweetId: '12345', handle: 'a' }).category,
    ).toBe('original');

    expect(
      classifyPost({ postUrl: 'https://x.com/a/status/12345', tweetId: '12345', handle: 'a', isReply: true }).category,
    ).toBe('reply');

    expect(
      classifyPost({
        postUrl: 'https://x.com/a/status/12345',
        tweetId: '12345',
        handle: 'a',
        text: 'Massive giveaway airdrop now!',
      }).category,
    ).toBe('promotional');

    expect(
      classifyPost({
        postUrl: 'https://x.com/a/status/12345',
        tweetId: '12345',
        handle: 'a',
        externalUrls: ['https://example.com'],
      }).category,
    ).toBe('external_link');

    expect(
      classifyPost({ postUrl: 'https://example.com/not-x', tweetId: null, handle: null }).category,
    ).toBe('unsupported');
  });

  it('evaluates inclusion and exclusion rules deterministically and safely', () => {
    const replyClass = classifyPost({
      postUrl: 'https://x.com/a/status/12345',
      tweetId: '12345',
      handle: 'a',
      isReply: true,
    });

    const excludedReply = evaluateProcessingRules(
      { classification: replyClass },
      { ...DEFAULT_GLOBAL_RULES, includeReplies: false },
    );
    expect(excludedReply.included).toBe(false);
    expect(excludedReply.matchedRule).toBe('excludeReplies');

    const origClass = classifyPost({
      postUrl: 'https://x.com/a/status/12345',
      tweetId: '12345',
      handle: 'a',
    });

    const excludedDomain = evaluateProcessingRules(
      { classification: origClass, externalUrls: ['https://sub.spam.com/deal'] },
      { ...DEFAULT_GLOBAL_RULES, excludedDomains: ['spam.com'] },
    );
    expect(excludedDomain.included).toBe(false);
    expect(excludedDomain.matchedRule).toBe('excludedDomain:sub.spam.com');

    const keywordMiss = evaluateProcessingRules(
      { classification: origClass, text: 'hello world' },
      { ...DEFAULT_GLOBAL_RULES, includeKeywords: ['typescript'] },
    );
    expect(keywordMiss.included).toBe(false);

    const keywordHit = evaluateProcessingRules(
      { classification: origClass, text: 'Learning TypeScript today' },
      { ...DEFAULT_GLOBAL_RULES, includeKeywords: ['typescript'] },
    );
    expect(keywordHit.included).toBe(true);
  });

  it('adapts pacing on rate limits and recovers toward baseline on success', () => {
    const backedOff = nextPacingOnRateLimit(DEFAULT_PACING_STATE, { reason: '429' }, DEFAULT_PACING_LIMITS, 1000);
    expect(backedOff.currentDelayMs).toBe(5000);
    expect(backedOff.consecutiveRateLimits).toBe(1);

    const withRetryAfter = nextPacingOnRateLimit(
      backedOff,
      { retryAfterMs: 20_000 },
      DEFAULT_PACING_LIMITS,
      2000,
    );
    expect(withRetryAfter.currentDelayMs).toBe(20_000);
    expect(withRetryAfter.cooldownUntil).toBe(22_000);

    const steppedDown = nextPacingOnSuccess(withRetryAfter, DEFAULT_PACING_LIMITS, 3000);
    expect(steppedDown.currentDelayMs).toBe(16_000);
    expect(steppedDown.consecutiveSuccesses).toBe(1);
  });

  it('makes precise recovery decisions and maps uncertain states to NEEDS_ATTENTION', () => {
    // 1. Confirmed completed via live X state
    const confirmed = decideRecoveryAction({
      item: makeQueueItem({ status: 'PENDING', interruptedRecovery: true }),
      lastStage: 'performing_repost',
      actualRepostStateOnX: 'reposted',
      maxRetryAttempts: 3,
    });
    expect(confirmed.outcome).toBe('CONFIRMED_COMPLETED');
    expect(confirmed.targetStatus).toBe('COMPLETED');

    // 2. Uncertain state after interruption -> NEEDS_ATTENTION
    const uncertain = decideRecoveryAction({
      item: makeQueueItem({ status: 'PENDING', interruptedRecovery: true }),
      lastStage: 'performing_repost',
      actualRepostStateOnX: 'unknown',
      maxRetryAttempts: 3,
    });
    expect(uncertain.outcome).toBe('STATE_UNCERTAIN');
    expect(uncertain.targetStatus).toBe('NEEDS_ATTENTION');

    // 3. Verified not-reposted -> SAFE_TO_RETRY
    const safeRetry = decideRecoveryAction({
      item: makeQueueItem({ status: 'PENDING', interruptedRecovery: true }),
      lastStage: 'performing_repost',
      actualRepostStateOnX: 'not-reposted',
      maxRetryAttempts: 3,
    });
    expect(safeRetry.outcome).toBe('SAFE_TO_RETRY');
    expect(safeRetry.targetStatus).toBe('PENDING');

    // 4. Exhausted retries -> PERMANENTLY_FAILED
    const exhausted = decideRecoveryAction({
      item: makeQueueItem({ retryCount: 3 }),
      actualRepostStateOnX: 'not-reposted',
      maxRetryAttempts: 3,
    });
    expect(exhausted.outcome).toBe('PERMANENTLY_FAILED');
    expect(exhausted.targetStatus).toBe('FAILED');
  });
});
