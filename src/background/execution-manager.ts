import {
  DEFAULT_EXECUTION_STATE,
  DEFAULT_SETTINGS,
  SESSIONS_MAX_ENTRIES,
  STORAGE_KEYS,
  X_CHAT_URL,
} from '../shared/constants';
import { createMessage, type MessageResponse, MSG_TYPES, type MsgType } from '../shared/messaging';
import type {
  ExecutionSession,
  ExecutionState,
  GroupConfig,
  GroupConversation,
  UserSettings,
} from '../shared/types';
import { dataSaverManager } from '../modules/data-saver';
import { betaAuthManager } from '../modules/beta-auth';
import { diagnosticsLogger } from '../modules/diagnostics';
import { filterValidSelectedGroupIds, mergeScannedGroups } from '../modules/groups';
import { resolveGroupSettings } from '../modules/groups/config';
import { adaptivePacer } from '../modules/intelligence/pacing';
import {
  getGroupCompletion,
  getQueueCounts,
  nextPendingItem,
  nextRetryWaitMs,
  renderCompletionTemplate,
} from '../modules/queue';
import { evaluateRetry } from '../modules/retry';
import { storage } from '../modules/storage';
import { runStorageMigrations } from '../modules/storage/migrations';
import { QueueManager } from './queue-manager';

const DELAY_BETWEEN_POSTS_MS: Record<number, [number, number]> = {
  1: [800, 1400],
  2: [1400, 2200],
  3: [2200, 3500],
  4: [3500, 5500],
  5: [5000, 8000],
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomBetween(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export class ExecutionManager {
  private abortRequested = false;
  private activeRun = false;
  private activeTabId: number | null = null;
  private recoveryPromise: Promise<void> | null = null;
  readonly queueManager = new QueueManager(storage);

  async recoverOnStartup(): Promise<void> {
    if (this.recoveryPromise) return this.recoveryPromise;
    this.recoveryPromise = this.performRecovery().finally(() => {
      this.recoveryPromise = null;
    });
    return this.recoveryPromise;
  }

  private async performRecovery(): Promise<void> {
    await runStorageMigrations(storage).catch(() => undefined);
    await dataSaverManager.disable().catch(() => undefined);
    const resetCount = await this.queueManager.resetInterruptedItems();
    const state = await this.getExecutionState();

    if (state.isRunning) {
      await this.setExecutionState({
        ...state,
        isRunning: false,
        phase: 'stopped',
        stage: 'idle',
        message: 'Execution interrupted by browser restart. Click Resume to continue.',
        updatedAt: Date.now(),
      });

      if (state.sessionId) {
        await this.finalizeSession(state.sessionId, 'interrupted', 'Service worker restarted mid-run.');
      }

      await betaAuthManager.ensureAuthorized().catch(() => undefined);

      const settings = await this.getSettings();
      await diagnosticsLogger.log(
        {
          level: 'WARN',
          operation: 'startup_recovery',
          sessionId: state.sessionId,
          message: `Recovered from interrupted run; reset ${resetCount} processing item(s) for verification.`,
          metadata: { resetCount },
        },
        { minLevel: settings.logLevel, maxEntries: settings.logRetentionMax },
      );
    }
  }

  async getSettings(): Promise<UserSettings> {
    const saved = await storage.get<Partial<UserSettings>>(STORAGE_KEYS.SETTINGS, {});
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      globalRules: {
        ...DEFAULT_SETTINGS.globalRules,
        ...(saved?.globalRules ?? {}),
      },
    };
  }

  async getExecutionState(): Promise<ExecutionState> {
    return storage.get<ExecutionState>(STORAGE_KEYS.EXECUTION_STATE, DEFAULT_EXECUTION_STATE);
  }

  private async setExecutionState(patch: Partial<ExecutionState>): Promise<ExecutionState> {
    return storage.update<ExecutionState>(
      STORAGE_KEYS.EXECUTION_STATE,
      (curr) => ({ ...curr, ...patch, updatedAt: Date.now() }),
      DEFAULT_EXECUTION_STATE,
    );
  }

  private async startSessionRecord(sessionId: string, groupIds: string[]): Promise<void> {
    const session: ExecutionSession = {
      sessionId,
      startedAt: Date.now(),
      endedAt: null,
      status: 'running',
      groupIds,
      totalProcessed: 0,
      completedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      needsAttentionCount: 0,
      error: null,
    };

    await storage.update<ExecutionSession[]>(
      STORAGE_KEYS.SESSIONS,
      (curr) => [session, ...curr].slice(0, SESSIONS_MAX_ENTRIES),
      [],
    );
  }

  private async finalizeSession(
    sessionId: string,
    status: ExecutionSession['status'],
    error: string | null = null,
  ): Promise<void> {
    const queue = await this.queueManager.getQueue();
    const counts = getQueueCounts(queue);
    await storage.update<ExecutionSession[]>(
      STORAGE_KEYS.SESSIONS,
      (curr) =>
        curr.map((s) =>
          s.sessionId === sessionId
            ? {
                ...s,
                endedAt: Date.now(),
                status,
                totalProcessed: counts.completed + counts.failed + counts.skipped + counts.needsAttention,
                completedCount: counts.completed,
                failedCount: counts.failed,
                skippedCount: counts.skipped,
                needsAttentionCount: counts.needsAttention,
                error,
              }
            : s,
        ),
      [],
    );
  }

  private async ensureXTab(url = X_CHAT_URL): Promise<chrome.tabs.Tab> {
    if (this.activeTabId != null) {
      const existing = await chrome.tabs.get(this.activeTabId).catch(() => null);
      if (existing && existing.id != null) {
        return existing;
      }
    }

    const tabs = await chrome.tabs.query({ url: ['https://x.com/*', 'https://twitter.com/*'] });
    const preferred = tabs.find((t) => t.active) ?? tabs[0];
    if (preferred?.id != null) {
      this.activeTabId = preferred.id;
      return preferred;
    }

    const created = await chrome.tabs.create({ url, active: true });
    this.activeTabId = created.id ?? null;
    return created;
  }

  private async navigateTab(tabId: number, url: string): Promise<void> {
    await chrome.tabs.update(tabId, { url, active: true });
    const deadline = Date.now() + 20_000;

    while (Date.now() < deadline) {
      if (this.abortRequested) throw new Error('Execution stopped.');
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab) throw new Error('The X tab was closed.');
      if (tab.status === 'complete' && !tab.pendingUrl) {
        const ping = await this.sendToTab<{ ready: boolean; health: string }>(
          tabId,
          MSG_TYPES.CS_PING,
          {},
          3000,
        ).catch(() => null);
        if (ping?.ready) return;
      }
      await sleep(350);
    }
    throw new Error('Timed out waiting for X page to load.');
  }

  private async sendToTab<T>(tabId: number, type: MsgType, payload: unknown, timeoutMs = 60_000): Promise<T> {
    const envelope = createMessage(type, payload);
    const responsePromise = chrome.tabs.sendMessage(tabId, envelope) as Promise<MessageResponse<T>>;
    const timeoutPromise = new Promise<never>((_resolve, reject) =>
      setTimeout(() => reject(new Error(`${type} timed out`)), timeoutMs),
    );
    const res = await Promise.race([responsePromise, timeoutPromise]);
    if (!res?.ok) {
      const err = new Error(res?.error || `${type} failed`) as Error & { code?: string };
      err.code = res?.code;
      throw err;
    }
    return res.data as T;
  }

  private async ensureContentScriptReady(tabId: number): Promise<void> {
    const ping = await this.sendToTab<{ ready: boolean }>(tabId, MSG_TYPES.CS_PING, {}, 1500).catch(() => null);
    if (ping?.ready) return;

    // Tab was likely open before the extension was loaded/reloaded; reload once so manifest content scripts attach.
    await chrome.tabs.reload(tabId);
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      if (this.abortRequested) throw new Error('Execution stopped.');
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab) throw new Error('The X tab was closed.');
      if (tab.status === 'complete' && !tab.pendingUrl) {
        const retried = await this.sendToTab<{ ready: boolean }>(tabId, MSG_TYPES.CS_PING, {}, 2000).catch(() => null);
        if (retried?.ready) return;
      }
      await sleep(350);
    }
    throw new Error('Could not connect to the X page. Try refreshing the X tab.');
  }

  async openXChat(): Promise<{ tabId: number }> {
    const tab = await this.ensureXChatTab();
    if (tab.id == null) throw new Error('Could not open X Chat tab.');
    await chrome.tabs.update(tab.id, { active: true });
    return { tabId: tab.id };
  }

  private async ensureXChatTab(): Promise<chrome.tabs.Tab> {
    const tab = await this.ensureXTab(X_CHAT_URL);
    if (tab.id != null && !String(tab.url ?? '').includes('/i/chat')) {
      await this.navigateTab(tab.id, X_CHAT_URL);
    }
    return tab;
  }

  private async assertBetaAuthorized(): Promise<void> {
    const auth = await betaAuthManager.ensureAuthorized();
    if (!auth.authorized) {
      throw new Error(auth.message || 'Beta authorization required.');
    }
  }

  async scanGroups(): Promise<{ groups: GroupConversation[] }> {
    if (this.activeRun) {
      throw new Error('Stop active execution before scanning groups.');
    }

    await this.assertBetaAuthorized();

    const settings = await this.getSettings();
    this.abortRequested = false;
    this.activeRun = true;

    try {
      await this.setExecutionState({
        phase: 'scanning',
        stage: 'reading_group',
        isRunning: true,
        message: 'Scanning X Chat inbox for groups…',
        lastError: null,
        startedAt: Date.now(),
      });

      const tab = await this.ensureXTab(X_CHAT_URL);
      if (tab.id == null) throw new Error('No X tab available.');
      if (!String(tab.url ?? '').includes('/i/chat')) {
        await this.navigateTab(tab.id, X_CHAT_URL);
      } else {
        await this.ensureContentScriptReady(tab.id);
      }

      const data = await this.sendToTab<{ groups: GroupConversation[] }>(
        tab.id,
        MSG_TYPES.CS_SCAN_GROUPS,
        { delayLevel: settings.delayLevel },
        120_000,
      );

      const existing = await storage.get<Record<string, GroupConversation>>(STORAGE_KEYS.GROUPS, {});
      const merged = mergeScannedGroups(existing, data.groups ?? []);
      await storage.set(STORAGE_KEYS.GROUPS, merged);

      await diagnosticsLogger.log(
        {
          level: 'INFO',
          operation: 'scan_groups',
          message: `Scanned ${data.groups?.length ?? 0} group(s).`,
        },
        { minLevel: settings.logLevel, maxEntries: settings.logRetentionMax },
      );

      await this.setExecutionState({
        phase: 'idle',
        stage: 'idle',
        isRunning: false,
        message: `Found ${data.groups?.length ?? 0} group(s).`,
      });

      return { groups: Object.values(merged) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await diagnosticsLogger.log(
        {
          level: 'ERROR',
          operation: 'scan_groups',
          errorCategory: 'UNKNOWN',
          message: `Group scan failed: ${msg}`,
        },
        { minLevel: settings.logLevel, maxEntries: settings.logRetentionMax },
      );
      await this.setExecutionState({
        phase: 'error',
        stage: 'idle',
        isRunning: false,
        lastError: msg,
        message: `Scan failed: ${msg}`,
      });
      throw err;
    } finally {
      this.activeRun = false;
    }
  }

  async startExecution(mode: 'start' | 'resume'): Promise<{ started: boolean }> {
    if (this.activeRun) {
      throw new Error('Execution is already running.');
    }

    await this.assertBetaAuthorized();

    this.abortRequested = false;
    this.activeRun = true;

    const settings = await this.getSettings();
    const groups = await storage.get<Record<string, GroupConversation>>(STORAGE_KEYS.GROUPS, {});
    const rawSelected = await storage.get<string[]>(STORAGE_KEYS.SELECTED_GROUP_IDS, []);
    const selectedIds = filterValidSelectedGroupIds(rawSelected, groups);

    if (mode === 'start' && selectedIds.length === 0) {
      this.activeRun = false;
      throw new Error('Select at least one available group first.');
    }

    void this.runLoop(mode, selectedIds, groups, settings);
    return { started: true };
  }

  private async runLoop(
    mode: 'start' | 'resume',
    selectedIds: string[],
    groups: Record<string, GroupConversation>,
    settings: UserSettings,
  ): Promise<void> {
    const prevState = await this.getExecutionState();
    const sessionId =
      mode === 'resume' && prevState.sessionId
        ? prevState.sessionId
        : `sess-${Date.now().toString(36)}`;

    if (mode === 'start' || !prevState.sessionId) {
      await this.startSessionRecord(sessionId, selectedIds);
    }

    const groupConfigs = await storage.get<Record<string, GroupConfig>>(STORAGE_KEYS.GROUP_CONFIGS, {});
    try {
      const tab = await this.ensureXTab(X_CHAT_URL);
      if (tab.id == null) throw new Error('No X tab available.');

      if (settings.dataSaverEnabled) {
        await dataSaverManager.enable(tab.id);
      }

      await this.queueManager.resetInterruptedItems();

      if (mode === 'start') {
        await this.setExecutionState({
          sessionId,
          phase: 'collecting',
          stage: 'reading_group',
          isRunning: true,
          tabId: tab.id,
          startedAt: Date.now(),
          lastError: null,
          completedGroupIds: [],
          completionSentGroupIds: [],
          message: `Collecting links from ${selectedIds.length} group(s)…`,
        });

        for (const groupId of selectedIds) {
          if (this.abortRequested) break;
          const group = groups[groupId];
          if (!group) continue;
          const effectiveGroup = resolveGroupSettings(settings, groupConfigs[groupId]);
          if (!effectiveGroup.enabled) continue;

          await this.setExecutionState({
            activeGroupId: groupId,
            stage: 'reading_group',
            message: `Reading group: ${group.name}…`,
          });

          await this.navigateTab(tab.id, group.url);
          const extracted = await this.sendToTab<{
            posts: Array<{ link: any; messageKey: string; sharedAt: number | null }>;
            shortlinks: Array<{ shortlink: { url: string }; messageKey: string; sharedAt: number | null }>;
          }>(
            tab.id,
            MSG_TYPES.CS_READ_GROUP,
            {
              fallbackHours: settings.fallbackHours,
              maxMessages: settings.maxMessagesPerGroup,
              maxScrollSeconds: settings.maxScrollSeconds,
              delayLevel: settings.delayLevel,
              includeOwnMessages: settings.includeOwnMessages,
              includeSelfPosts: settings.includeSelfPosts,
            },
            (settings.maxScrollSeconds + 30) * 1000,
          );

          const enq = await this.queueManager.enqueueGroupExtraction(groupId, extracted, settings, {
            rules: effectiveGroup.rules,
            maxPostsPerRun: effectiveGroup.maxPostsPerRun,
          });
          await diagnosticsLogger.log(
            {
              level: 'INFO',
              operation: 'collect_group',
              sessionId,
              groupId,
              message: `Collected ${enq.added} new, ${enq.merged} merged, ${enq.skippedProcessed} skipped.`,
            },
            { minLevel: settings.logLevel, maxEntries: settings.logRetentionMax },
          );
        }
      }

      const processedGroupsInRun = new Set<string>();

      if (!this.abortRequested) {
        await this.setExecutionState({
          sessionId,
          phase: 'reposting',
          stage: 'navigating_post',
          isRunning: true,
          tabId: tab.id,
          message: 'Processing repost queue…',
        });

        while (!this.abortRequested) {
          const authCheck = await betaAuthManager.ensureAuthorized();
          if (!authCheck.authorized) {
            this.abortRequested = true;
            await this.setExecutionState({
              lastError: authCheck.message ?? 'Beta authorization could not be renewed.',
              message: `Stopped safely: ${authCheck.message ?? 'Beta authorization invalid.'}`,
            });
            break;
          }

          const queue = await this.queueManager.getQueue();
          const next = nextPendingItem(queue, selectedIds);
          if (!next) {
            const retryWait = nextRetryWaitMs(queue);
            if (retryWait !== null) {
              await this.setExecutionState({
                message: `Waiting ${Math.ceil(retryWait / 1000)}s before retrying queued item…`,
              });
              await sleep(Math.min(retryWait, 5_000));
              continue;
            }
            break;
          }

          processedGroupsInRun.add(next.sourceGroupId);
          await this.processSingleItem(tab.id, next.id, settings, sessionId);

          if (!this.abortRequested) {
            if (settings.adaptivePacingEnabled) {
              const pacing = await adaptivePacer.getState(settings.baselineIntervalMs);
              await sleep(pacing.currentDelayMs);
            } else {
              const [minD, maxD] = DELAY_BETWEEN_POSTS_MS[settings.delayLevel] ?? DELAY_BETWEEN_POSTS_MS[3];
              await sleep(randomBetween(minD, maxD));
            }
          }
        }
      }

      if (!this.abortRequested && settings.sendCompletionMessage && processedGroupsInRun.size > 0) {
        await this.trySendCompletionMessages(
          tab.id,
          selectedIds.filter((id) => processedGroupsInRun.has(id)),
          groups,
          settings,
          sessionId,
        );
      }

      const finalStatus = this.abortRequested ? 'stopped' : 'completed';
      await this.finalizeSession(sessionId, finalStatus);
      await this.setExecutionState({
        phase: finalStatus,
        stage: 'idle',
        isRunning: false,
        activeGroupId: null,
        activeItemId: null,
        message: this.abortRequested ? 'Execution stopped. Queue preserved.' : 'Execution completed.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.finalizeSession(sessionId, 'error', msg);
      await diagnosticsLogger.log(
        {
          level: 'ERROR',
          operation: 'execution_loop',
          sessionId,
          errorCategory: 'UNKNOWN',
          message: `Execution error: ${msg}`,
        },
        { minLevel: settings.logLevel, maxEntries: settings.logRetentionMax },
      );
      await this.setExecutionState({
        phase: 'error',
        stage: 'idle',
        isRunning: false,
        activeItemId: null,
        lastError: msg,
        message: `Execution error: ${msg}`,
      });
    } finally {
      await dataSaverManager.disable().catch(() => undefined);
      this.activeRun = false;
    }
  }

  private async processSingleItem(
    tabId: number,
    itemId: string,
    settings: UserSettings,
    sessionId: string | null,
  ): Promise<void> {
    const queue = await this.queueManager.getQueue();
    const item = queue[itemId];
    if (!item) return;

    if (!item.tweetId) {
      await this.queueManager.updateItemStatus(item.id, 'NEEDS_ATTENTION', {
        error: 'Shortlink could not be resolved to a valid post.',
        errorCode: 'shortlink-unresolved',
        errorCategory: 'PERMANENT_UNAVAILABLE',
        sessionId,
      });
      return;
    }

    await this.queueManager.updateItemStatus(item.id, 'PROCESSING', { sessionId });
    await this.setExecutionState({
      activeItemId: item.id,
      activeGroupId: item.sourceGroupId,
      stage: 'navigating_post',
      message: `Reposting ${item.handle ? `@${item.handle}` : item.tweetId}…`,
    });

    try {
      await this.navigateTab(tabId, item.postUrl);
      await this.setExecutionState({ stage: 'performing_repost' });

      await this.sendToTab(
        tabId,
        MSG_TYPES.CS_REPOST_POST,
        {
          tweetId: item.tweetId,
          redoReposted: item.interruptedRecovery ? false : settings.redoReposted,
        },
        45_000,
      );

      await this.queueManager.updateItemStatus(item.id, 'COMPLETED', { sessionId });
      if (settings.adaptivePacingEnabled) {
        await adaptivePacer.recordSuccess(settings.baselineIntervalMs);
      }
      await diagnosticsLogger.log(
        {
          level: 'INFO',
          operation: 'repost_item',
          sessionId,
          queueItemId: item.id,
          groupId: item.sourceGroupId,
          message: `Completed repost for ${item.tweetId}.`,
        },
        { minLevel: settings.logLevel, maxEntries: settings.logRetentionMax },
      );
    } catch (err) {
      if (this.abortRequested) {
        await this.queueManager.updateItemStatus(item.id, 'PENDING', { sessionId });
        return;
      }

      const code = (err as { code?: string })?.code ?? 'repost-error';
      const msg = err instanceof Error ? err.message : String(err);
      const retryEval = evaluateRetry(item.retry, { code, message: msg }, settings);
      if (
        settings.adaptivePacingEnabled &&
        (retryEval.errorCategory === 'RATE_LIMIT' || retryEval.errorCategory === 'TRANSIENT_NETWORK')
      ) {
        await adaptivePacer.recordRateLimit({
          baselineMs: settings.baselineIntervalMs,
          reason: retryEval.errorCategory,
        });
      }

      await diagnosticsLogger.log(
        {
          level: retryEval.shouldRetry ? 'WARN' : 'ERROR',
          operation: 'repost_item',
          sessionId,
          queueItemId: item.id,
          groupId: item.sourceGroupId,
          errorCategory: retryEval.errorCategory,
          message: `${msg} (attempt ${retryEval.nextRetryMetadata.attemptCount}, retry=${retryEval.shouldRetry})`,
        },
        { minLevel: settings.logLevel, maxEntries: settings.logRetentionMax },
      );

      if (retryEval.shouldRetry) {
        await this.queueManager.updateItemStatus(item.id, 'PENDING', {
          error: msg,
          errorCode: code,
          errorCategory: retryEval.errorCategory,
          incrementRetry: true,
          retry: retryEval.nextRetryMetadata,
          sessionId,
        });
        return;
      }

      const nextStatus =
        retryEval.errorCategory === 'DOM_UNCERTAIN' ||
        retryEval.errorCategory === 'AUTH_REQUIRED' ||
        retryEval.errorCategory === 'PERMANENT_UNAVAILABLE'
          ? 'NEEDS_ATTENTION'
          : 'FAILED';

      await this.queueManager.updateItemStatus(item.id, nextStatus, {
        error: msg,
        errorCode: code,
        errorCategory: retryEval.errorCategory,
        incrementRetry: true,
        retry: retryEval.nextRetryMetadata,
        sessionId,
      });

      if (retryEval.errorCategory === 'AUTH_REQUIRED') {
        this.abortRequested = true;
      }
    }
  }

  private async trySendCompletionMessages(
    tabId: number,
    selectedIds: string[],
    groups: Record<string, GroupConversation>,
    settings: UserSettings,
    sessionId: string,
  ): Promise<void> {
    const state = await this.getExecutionState();
    const alreadySent = new Set(state.completionSentGroupIds ?? []);
    const queue = await this.queueManager.getQueue();

    for (const groupId of selectedIds) {
      if (this.abortRequested) break;
      if (alreadySent.has(groupId)) continue;
      const group = groups[groupId];
      if (!group) continue;

      const completion = getGroupCompletion(queue, groupId);
      if (settings.onlySendWhenComplete && !completion.allHandled) continue;
      if (completion.total === 0) continue;

      const text = renderCompletionTemplate(settings.completionTemplate, {
        count: completion.completed,
        group: group.name,
      });

      await this.setExecutionState({
        phase: 'finishing',
        stage: 'sending_completion',
        activeGroupId: groupId,
        message: `Sending completion message to ${group.name}…`,
      });

      await this.navigateTab(tabId, group.url);
      await this.sendToTab(tabId, MSG_TYPES.CS_SEND_COMPLETION, { text }, 20_000);

      alreadySent.add(groupId);
      await this.setExecutionState({
        completionSentGroupIds: Array.from(alreadySent),
      });
      await diagnosticsLogger.log(
        {
          level: 'INFO',
          operation: 'send_completion',
          sessionId,
          groupId,
          message: `Sent completion message to ${group.name}.`,
        },
        { minLevel: settings.logLevel, maxEntries: settings.logRetentionMax },
      );
    }
  }

  async manualRepost(itemId: string): Promise<{ ok: boolean }> {
    if (this.activeRun) {
      throw new Error('Stop active execution before running a manual repost.');
    }

    await this.assertBetaAuthorized();

    this.abortRequested = false;
    this.activeRun = true;
    const settings = await this.getSettings();

    try {
      const tab = await this.ensureXTab(X_CHAT_URL);
      if (tab.id == null) throw new Error('No X tab available.');
      if (settings.dataSaverEnabled) {
        await dataSaverManager.enable(tab.id);
      }

      await this.setExecutionState({
        phase: 'reposting',
        stage: 'navigating_post',
        isRunning: true,
        tabId: tab.id,
        activeItemId: itemId,
        message: 'Running manual repost…',
      });

      await this.processSingleItem(tab.id, itemId, settings, null);

      await this.setExecutionState({
        phase: 'idle',
        stage: 'idle',
        isRunning: false,
        activeItemId: null,
        message: 'Manual repost finished.',
      });
      return { ok: true };
    } finally {
      await dataSaverManager.disable().catch(() => undefined);
      this.activeRun = false;
    }
  }

  async sendCompletionMessageNow(groupId: string): Promise<{ sent: boolean }> {
    if (this.activeRun) {
      throw new Error('Stop active execution first.');
    }
    const settings = await this.getSettings();
    const groups = await storage.get<Record<string, GroupConversation>>(STORAGE_KEYS.GROUPS, {});
    const group = groups[groupId];
    if (!group) throw new Error('Group not found.');

    const queue = await this.queueManager.getQueue();
    const completion = getGroupCompletion(queue, groupId);
    if (settings.onlySendWhenComplete && !completion.allHandled) {
      throw new Error('Complete or skip all items in this group first.');
    }

    const tab = await this.ensureXTab(group.url);
    if (tab.id == null) throw new Error('No X tab available.');
    await this.navigateTab(tab.id, group.url);

    const text = renderCompletionTemplate(settings.completionTemplate, {
      count: completion.completed,
      group: group.name,
    });
    return this.sendToTab<{ sent: boolean }>(tab.id, MSG_TYPES.CS_SEND_COMPLETION, { text }, 20_000);
  }

  async stopExecution(): Promise<{ stopped: boolean }> {
    this.abortRequested = true;
    if (this.activeTabId != null) {
      await this.sendToTab(this.activeTabId, MSG_TYPES.CS_STOP, {}, 3000).catch(() => undefined);
    }
    await dataSaverManager.disable().catch(() => undefined);
    await this.queueManager.resetInterruptedItems();

    const state = await this.getExecutionState();
    if (state.sessionId) {
      await this.finalizeSession(state.sessionId, 'stopped');
    }

    await this.setExecutionState({
      phase: 'stopped',
      stage: 'idle',
      isRunning: false,
      activeItemId: null,
      message: 'Stopped by user. Queue preserved.',
    });
    return { stopped: true };
  }
}

export const executionManager = new ExecutionManager();
