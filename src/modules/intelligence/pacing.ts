import { DEFAULT_PACING_STATE, STORAGE_KEYS } from '../../shared/constants';
import type { PacingState } from '../../shared/types';
import { storage, type StorageAdapter } from '../storage';

export interface PacingLimits {
  baselineMs: number;
  minMs: number;
  maxMs: number;
}

export const DEFAULT_PACING_LIMITS: PacingLimits = {
  baselineMs: 2_500,
  minMs: 800,
  maxMs: 60_000,
};

export function nextPacingOnSuccess(
  state: PacingState,
  limits: PacingLimits = DEFAULT_PACING_LIMITS,
  now = Date.now(),
): PacingState {
  const consecutiveSuccesses = state.consecutiveSuccesses + 1;
  // Gradually step down delay toward baseline after consecutive successes
  const stepped =
    state.currentDelayMs > limits.baselineMs
      ? Math.max(limits.baselineMs, Math.round(state.currentDelayMs * 0.8))
      : limits.baselineMs;

  return {
    currentDelayMs: Math.min(limits.maxMs, Math.max(limits.minMs, stepped)),
    consecutiveSuccesses,
    consecutiveRateLimits: 0,
    cooldownUntil: null,
    lastReason: consecutiveSuccesses >= 3 ? 'recovered_to_baseline' : 'success_step_down',
    updatedAt: now,
  };
}

export function nextPacingOnRateLimit(
  state: PacingState,
  options: { retryAfterMs?: number | null; reason?: string } = {},
  limits: PacingLimits = DEFAULT_PACING_LIMITS,
  now = Date.now(),
): PacingState {
  const consecutiveRateLimits = state.consecutiveRateLimits + 1;
  const multiplied = Math.round(Math.max(state.currentDelayMs, limits.baselineMs) * 2);
  const nextDelay = Math.min(
    limits.maxMs,
    Math.max(limits.minMs, options.retryAfterMs ?? multiplied),
  );

  return {
    currentDelayMs: nextDelay,
    consecutiveSuccesses: 0,
    consecutiveRateLimits,
    cooldownUntil: options.retryAfterMs ? now + Math.min(limits.maxMs * 5, options.retryAfterMs) : null,
    lastReason: options.reason ?? 'rate_limit_backoff',
    updatedAt: now,
  };
}

export class AdaptivePacer {
  constructor(private readonly store: StorageAdapter = storage) {}

  async getState(baselineMs = DEFAULT_PACING_LIMITS.baselineMs): Promise<PacingState> {
    const saved = await this.store.get<PacingState>(STORAGE_KEYS.PACING_STATE, {
      ...DEFAULT_PACING_STATE,
      currentDelayMs: baselineMs,
    });
    return saved;
  }

  async recordSuccess(baselineMs = DEFAULT_PACING_LIMITS.baselineMs): Promise<PacingState> {
    const limits = { ...DEFAULT_PACING_LIMITS, baselineMs };
    return this.store.update<PacingState>(
      STORAGE_KEYS.PACING_STATE,
      (curr) => nextPacingOnSuccess(curr, limits),
      { ...DEFAULT_PACING_STATE, currentDelayMs: baselineMs },
    );
  }

  async recordRateLimit(
    options: { retryAfterMs?: number | null; reason?: string; baselineMs?: number } = {},
  ): Promise<PacingState> {
    const baselineMs = options.baselineMs ?? DEFAULT_PACING_LIMITS.baselineMs;
    const limits = { ...DEFAULT_PACING_LIMITS, baselineMs };
    return this.store.update<PacingState>(
      STORAGE_KEYS.PACING_STATE,
      (curr) => nextPacingOnRateLimit(curr, options, limits),
      { ...DEFAULT_PACING_STATE, currentDelayMs: baselineMs },
    );
  }
}

export const adaptivePacer = new AdaptivePacer();
