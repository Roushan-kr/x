import type { ExecutionState, PacingState, ProcessingRuleSet, UserSettings } from '../types';

export const CURRENT_SCHEMA_VERSION = 2;

export const STORAGE_KEYS = {
  SCHEMA_VERSION: 'agr:schemaVersion',
  GROUPS: 'agr:groups',
  SELECTED_GROUP_IDS: 'agr:selectedGroupIds',
  GROUP_CONFIGS: 'agr:groupConfigs',
  QUEUE: 'agr:queue',
  PROCESSED_POST_IDS: 'agr:processedPostIds',
  HISTORY: 'agr:history',
  SESSIONS: 'agr:sessions',
  LOGS: 'agr:logs',
  SETTINGS: 'agr:settings',
  EXECUTION_STATE: 'agr:executionState',
  PACING_STATE: 'agr:pacingState',
  BETA_AUTH: 'agr:betaAuth',
  APP_CONFIG: 'agr:appConfig',
  TCO_CACHE: 'agr:tcoCache',
} as const;

export const BETA_API_BASE_URL = 'https://agr-beta-auth.kumar7roushanjha2005.workers.dev';

export const DEFAULT_GLOBAL_RULES: ProcessingRuleSet = {
  includeReplies: true,
  includeExternalLinks: true,
  excludedDomains: [],
  includeKeywords: [],
  excludeKeywords: [],
  excludedCategories: [],
};

export const DEFAULT_SETTINGS: UserSettings = {
  dataSaverEnabled: true,
  fallbackHours: 25,
  maxMessagesPerGroup: 1500,
  maxScrollSeconds: 180,
  delayLevel: 3,
  includeOwnMessages: false,
  includeSelfPosts: false,
  redoReposted: false,
  sendCompletionMessage: false,
  onlySendWhenComplete: true,
  completionTemplate: 'Done All ✅',
  maxRetryAttempts: 3,
  initialRetryDelayMs: 5_000,
  maxRetryDelayMs: 120_000,
  logLevel: 'INFO',
  logRetentionMax: 500,
  baselineIntervalMs: 2_500,
  adaptivePacingEnabled: true,
  historyRetentionDays: 30,
  completionNotifications: true,
  globalRules: DEFAULT_GLOBAL_RULES,
};

export const DEFAULT_EXECUTION_STATE: ExecutionState = {
  sessionId: null,
  phase: 'idle',
  stage: 'idle',
  isRunning: false,
  activeGroupId: null,
  activeItemId: null,
  tabId: null,
  message: null,
  startedAt: null,
  updatedAt: null,
  lastError: null,
  completedGroupIds: [],
  completionSentGroupIds: [],
};

export const DEFAULT_PACING_STATE: PacingState = {
  currentDelayMs: 2_500,
  consecutiveSuccesses: 0,
  consecutiveRateLimits: 0,
  cooldownUntil: null,
  lastReason: 'baseline',
  updatedAt: 0,
};

export const DATA_SAVER_RULE_IDS = [9201, 9202, 9203] as const;

export const X_CHAT_URL = 'https://x.com/i/chat';

export const PROCESSED_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const TCO_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const HISTORY_MAX_ENTRIES = 500;
export const SESSIONS_MAX_ENTRIES = 100;
