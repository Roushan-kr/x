import type { ExecutionState, UserSettings } from '../types';

export const STORAGE_KEYS = {
  GROUPS: 'agr:groups',
  SELECTED_GROUP_IDS: 'agr:selectedGroupIds',
  QUEUE: 'agr:queue',
  PROCESSED_POST_IDS: 'agr:processedPostIds',
  HISTORY: 'agr:history',
  SETTINGS: 'agr:settings',
  EXECUTION_STATE: 'agr:executionState',
  APP_CONFIG: 'agr:appConfig',
  TCO_CACHE: 'agr:tcoCache',
} as const;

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
};

export const DEFAULT_EXECUTION_STATE: ExecutionState = {
  phase: 'idle',
  isRunning: false,
  activeGroupId: null,
  activeItemId: null,
  tabId: null,
  message: null,
  startedAt: null,
  updatedAt: null,
  lastError: null,
};

export const DATA_SAVER_RULE_IDS = [9201, 9202, 9203] as const;

export const X_CHAT_URL = 'https://x.com/i/chat';

export const PROCESSED_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const TCO_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const HISTORY_MAX_ENTRIES = 300;
