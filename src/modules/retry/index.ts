import type { ErrorCategory, RetryMetadata, UserSettings } from '../../shared/types';

export interface RetryPolicyConfig {
  maxRetryAttempts: number;
  initialRetryDelayMs: number;
  maxRetryDelayMs: number;
}

export interface RetryEvaluation {
  shouldRetry: boolean;
  requiresVerificationFirst: boolean;
  errorCategory: ErrorCategory;
  delayMs: number;
  nextRetryMetadata: RetryMetadata;
}

const NON_RETRYABLE_CATEGORIES = new Set<ErrorCategory>([
  'AUTH_REQUIRED',
  'PERMANENT_UNAVAILABLE',
]);

export function categorizeError(code: string | null | undefined, message = ''): ErrorCategory {
  const c = (code ?? '').toLowerCase();
  const msg = message.toLowerCase();

  if (c === 'login' || c === 'locked' || c === 'wrong-profile' || /log in|passcode|unauthorized/.test(msg)) {
    return 'AUTH_REQUIRED';
  }
  if (
    c === 'unavailable' ||
    c === 'shortlink-unresolved' ||
    /deleted|unavailable|suspended|protected|withheld|violated/.test(msg)
  ) {
    return 'PERMANENT_UNAVAILABLE';
  }
  if (c === 'rate-limit' || c === '429' || /rate limit|too many requests|over the .*limit/.test(msg)) {
    return 'RATE_LIMIT';
  }
  if (
    c === 'repost-control-missing' ||
    c === 'repost-state-unknown' ||
    c === 'repost-confirmation-missing' ||
    c === 'repost-unconfirmed' ||
    c === 'unrepost-confirmation-missing' ||
    c === 'unrepost-unconfirmed'
  ) {
    return 'DOM_UNCERTAIN';
  }
  if (
    c === 'timeout' ||
    c === 'no-receiver' ||
    c === 'page-not-ready' ||
    c === 'network' ||
    /timed out|network|loading|connection/.test(msg)
  ) {
    return 'TRANSIENT_NETWORK';
  }
  return 'UNKNOWN';
}

export function isRetryableCategory(category: ErrorCategory): boolean {
  return !NON_RETRYABLE_CATEGORIES.has(category);
}

/**
 * Computes exponential backoff with +/- 20% random jitter, capped at maxRetryDelayMs.
 */
export function computeBackoffDelay(
  attemptNumber: number,
  policy: RetryPolicyConfig,
  randomFn: () => number = Math.random,
): number {
  const safeAttempt = Math.max(1, attemptNumber);
  const exp = policy.initialRetryDelayMs * Math.pow(2, safeAttempt - 1);
  const capped = Math.min(policy.maxRetryDelayMs, exp);
  const jitterFactor = 0.8 + randomFn() * 0.4; // [0.8, 1.2]
  return Math.max(500, Math.min(policy.maxRetryDelayMs, Math.round(capped * jitterFactor)));
}

export function evaluateRetry(
  currentRetry: RetryMetadata | undefined,
  error: { code?: string | null; message: string },
  policy: Pick<UserSettings, 'maxRetryAttempts' | 'initialRetryDelayMs' | 'maxRetryDelayMs'>,
  options: { now?: number; retryAfterMs?: number | null; randomFn?: () => number } = {},
): RetryEvaluation {
  const now = options.now ?? Date.now();
  const prevAttempts = currentRetry?.attemptCount ?? 0;
  const nextAttempt = prevAttempts + 1;
  const errorCategory = categorizeError(error.code, error.message);

  const retryable = isRetryableCategory(errorCategory);
  const withinLimit = nextAttempt <= policy.maxRetryAttempts;
  const requiresVerificationFirst = errorCategory === 'DOM_UNCERTAIN';

  // Never automatically blindly retry ambiguous DOM outcomes; require state verification / Needs Attention.
  const shouldRetry = retryable && withinLimit && !requiresVerificationFirst;

  let delayMs = 0;
  if (shouldRetry) {
    delayMs = computeBackoffDelay(nextAttempt, policy, options.randomFn);
    if (options.retryAfterMs != null && options.retryAfterMs > delayMs) {
      delayMs = Math.min(policy.maxRetryDelayMs * 4, options.retryAfterMs);
    }
  }

  return {
    shouldRetry,
    requiresVerificationFirst,
    errorCategory,
    delayMs,
    nextRetryMetadata: {
      attemptCount: nextAttempt,
      lastAttemptAt: now,
      nextRetryAt: shouldRetry ? now + delayMs : null,
      lastError: error.message,
      errorCategory,
    },
  };
}
