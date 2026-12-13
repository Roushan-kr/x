import { DEFAULT_SETTINGS } from '../../shared/constants';
import type { DelayLevel, LogLevel, UserSettings } from '../../shared/types';

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function validateAndNormalizeSettings(
  input: Partial<UserSettings>,
  current: UserSettings = DEFAULT_SETTINGS,
): UserSettings {
  const merged = { ...current, ...input };

  const delayLevel = clampInt(merged.delayLevel, 1, 5, DEFAULT_SETTINGS.delayLevel) as DelayLevel;
  const logLevel: LogLevel = ['DEBUG', 'INFO', 'WARN', 'ERROR'].includes(merged.logLevel)
    ? merged.logLevel
    : DEFAULT_SETTINGS.logLevel;

  const initialRetryDelayMs = clampInt(
    merged.initialRetryDelayMs,
    1_000,
    60_000,
    DEFAULT_SETTINGS.initialRetryDelayMs,
  );
  const maxRetryDelayMs = clampInt(
    merged.maxRetryDelayMs,
    initialRetryDelayMs,
    600_000,
    DEFAULT_SETTINGS.maxRetryDelayMs,
  );

  return {
    ...merged,
    fallbackHours: clampInt(merged.fallbackHours, 1, 168, DEFAULT_SETTINGS.fallbackHours),
    maxMessagesPerGroup: clampInt(merged.maxMessagesPerGroup, 20, 5000, DEFAULT_SETTINGS.maxMessagesPerGroup),
    maxScrollSeconds: clampInt(merged.maxScrollSeconds, 10, 600, DEFAULT_SETTINGS.maxScrollSeconds),
    delayLevel,
    completionTemplate:
      typeof merged.completionTemplate === 'string' && merged.completionTemplate.trim()
        ? merged.completionTemplate.trim().slice(0, 500)
        : DEFAULT_SETTINGS.completionTemplate,
    maxRetryAttempts: clampInt(merged.maxRetryAttempts, 0, 10, DEFAULT_SETTINGS.maxRetryAttempts),
    initialRetryDelayMs,
    maxRetryDelayMs,
    logLevel,
    logRetentionMax: clampInt(merged.logRetentionMax, 50, 2000, DEFAULT_SETTINGS.logRetentionMax),
    baselineIntervalMs: clampInt(merged.baselineIntervalMs, 500, 30_000, DEFAULT_SETTINGS.baselineIntervalMs),
    historyRetentionDays: clampInt(merged.historyRetentionDays, 1, 365, DEFAULT_SETTINGS.historyRetentionDays),
    globalRules: {
      ...DEFAULT_SETTINGS.globalRules,
      ...(merged.globalRules ?? {}),
    },
  };
}
