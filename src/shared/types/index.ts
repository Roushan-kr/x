export type QueueStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'FAILED'
  | 'NEEDS_ATTENTION'
  | 'SKIPPED';

export type ErrorCategory =
  | 'RATE_LIMIT'
  | 'TRANSIENT_NETWORK'
  | 'DOM_UNCERTAIN'
  | 'AUTH_REQUIRED'
  | 'PERMANENT_UNAVAILABLE'
  | 'UNKNOWN';

export interface RetryMetadata {
  attemptCount: number;
  lastAttemptAt: number | null;
  nextRetryAt: number | null;
  lastError: string | null;
  errorCategory: ErrorCategory | null;
}

export type PostCategory =
  | 'original'
  | 'repost'
  | 'reply'
  | 'promotional'
  | 'media_heavy'
  | 'external_link'
  | 'unsupported'
  | 'unknown';

export interface PostClassification {
  category: PostCategory;
  reasons: string[];
  confidence: 'high' | 'medium' | 'low';
}

export interface RuleEvaluationResult {
  included: boolean;
  reasons: string[];
  matchedRule: string | null;
}

export interface QueueItem {
  id: string;
  postUrl: string;
  tweetId: string | null;
  handle: string | null;
  sourceGroupId: string;
  sourceGroupIds: string[];
  sharedBy: string | null;
  sharedAt: number | null;
  sourceMessageKey: string | null;
  status: QueueStatus;
  createdAt: number;
  processedAt: number | null;
  retryCount: number;
  retry?: RetryMetadata;
  error: string | null;
  errorCode: string | null;
  interruptedRecovery?: boolean;
  classification?: PostClassification;
  ruleEvaluation?: RuleEvaluationResult;
}

export interface GroupConversation {
  id: string;
  name: string;
  url: string;
  memberCount: number | null;
  lastActivityAt: number | null;
  unread: boolean;
  unavailable?: boolean;
  lastScannedAt: number;
}

export interface ProcessingRuleSet {
  includeReplies: boolean;
  includeExternalLinks: boolean;
  excludedDomains: string[];
  includeKeywords: string[];
  excludeKeywords: string[];
  excludedCategories: PostCategory[];
}

export interface GroupConfig {
  groupId: string;
  enabled: boolean;
  maxPostsPerRun: number | null;
  sendCompletionMessage: boolean | null;
  completionTemplate: string | null;
  rules: Partial<ProcessingRuleSet> | null;
}

export type DelayLevel = 1 | 2 | 3 | 4 | 5;
export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export interface UserSettings {
  dataSaverEnabled: boolean;
  fallbackHours: number;
  maxMessagesPerGroup: number;
  maxScrollSeconds: number;
  delayLevel: DelayLevel;
  includeOwnMessages: boolean;
  includeSelfPosts: boolean;
  redoReposted: boolean;
  sendCompletionMessage: boolean;
  onlySendWhenComplete: boolean;
  completionTemplate: string;
  // Phase 2: Retry & Diagnostics
  maxRetryAttempts: number;
  initialRetryDelayMs: number;
  maxRetryDelayMs: number;
  logLevel: LogLevel;
  logRetentionMax: number;
  // Phase 3: Pacing & Retention
  baselineIntervalMs: number;
  adaptivePacingEnabled: boolean;
  historyRetentionDays: number;
  completionNotifications: boolean;
  // Phase 4: Global Processing Rules
  globalRules: ProcessingRuleSet;
}

export type ExecutionPhase =
  | 'idle'
  | 'scanning'
  | 'collecting'
  | 'reposting'
  | 'finishing'
  | 'stopped'
  | 'completed'
  | 'error';

export type ExecutionStage =
  | 'idle'
  | 'reading_group'
  | 'navigating_post'
  | 'verifying_state'
  | 'performing_repost'
  | 'sending_completion';

export interface ExecutionState {
  sessionId: string | null;
  phase: ExecutionPhase;
  stage: ExecutionStage;
  isRunning: boolean;
  activeGroupId: string | null;
  activeItemId: string | null;
  tabId: number | null;
  message: string | null;
  startedAt: number | null;
  updatedAt: number | null;
  lastError: string | null;
  completedGroupIds: string[];
  completionSentGroupIds: string[];
}

export interface ExecutionSession {
  sessionId: string;
  startedAt: number;
  endedAt: number | null;
  status: 'running' | 'completed' | 'stopped' | 'interrupted' | 'error';
  groupIds: string[];
  totalProcessed: number;
  completedCount: number;
  failedCount: number;
  skippedCount: number;
  needsAttentionCount: number;
  error: string | null;
}

export interface DiagnosticLogEntry {
  id: string;
  timestamp: number;
  level: LogLevel;
  sessionId: string | null;
  queueItemId: string | null;
  groupId: string | null;
  operation: string;
  errorCategory: ErrorCategory | null;
  message: string;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface PacingState {
  currentDelayMs: number;
  consecutiveSuccesses: number;
  consecutiveRateLimits: number;
  cooldownUntil: number | null;
  lastReason: string | null;
  updatedAt: number;
}

export interface ProcessedPostRecord {
  tweetId: string;
  status: 'COMPLETED' | 'UNAVAILABLE';
  processedAt: number;
}

export interface HistoryEntry {
  id: string;
  sessionId?: string | null;
  tweetId: string | null;
  postUrl: string;
  groupId: string;
  status: QueueStatus;
  timestamp: number;
  errorCategory?: ErrorCategory | null;
  message?: string;
}

export interface ExtractedAnchor {
  href: string;
  text: string;
  title?: string;
}

export interface ChatMessage {
  key: string;
  kind: 'message' | 'separator';
  own: boolean;
  text: string;
  fullText: string;
  anchors: ExtractedAnchor[];
  ts: number | null;
  tsLow: number | null;
  olderThan?: number | null;
  senderHandle: string | null;
}
