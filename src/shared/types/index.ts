export type QueueStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'FAILED'
  | 'NEEDS_ATTENTION'
  | 'SKIPPED';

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
  error: string | null;
  errorCode: string | null;
  interruptedRecovery?: boolean;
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

export type DelayLevel = 1 | 2 | 3 | 4 | 5;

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

export interface ExecutionState {
  phase: ExecutionPhase;
  isRunning: boolean;
  activeGroupId: string | null;
  activeItemId: string | null;
  tabId: number | null;
  message: string | null;
  startedAt: number | null;
  updatedAt: number | null;
  lastError: string | null;
}

export interface ProcessedPostRecord {
  tweetId: string;
  status: 'COMPLETED' | 'UNAVAILABLE';
  processedAt: number;
}

export interface HistoryEntry {
  id: string;
  tweetId: string | null;
  postUrl: string;
  groupId: string;
  status: QueueStatus;
  timestamp: number;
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
