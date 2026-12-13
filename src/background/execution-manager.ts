import {
  DEFAULT_EXECUTION_STATE,
  DEFAULT_SETTINGS,
  STORAGE_KEYS,
  X_CHAT_URL,
} from '../shared/constants';
import { createMessage, type MessageResponse, MSG_TYPES, type MsgType } from '../shared/messaging';
import type { ExecutionState, GroupConversation, UserSettings } from '../shared/types';
import { dataSaverManager } from '../modules/data-saver';
import { filterValidSelectedGroupIds, mergeScannedGroups } from '../modules/groups';
import { getGroupCompletion, nextPendingItem, renderCompletionTemplate } from '../modules/queue';
import { storage } from '../modules/storage';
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
  readonly queueManager = new QueueManager(storage);

  async recoverOnStartup(): Promise<void> {
    await dataSaverManager.disable().catch(() => undefined);
    await this.queueManager.resetInterruptedItems();
    const state = await this.getExecutionState();
    if (state.isRunning) {
      await this.setExecutionState({
        ...state,
        isRunning: false,
        phase: 'stopped',
        message: 'Execution interrupted by browser restart. Click Resume to continue.',
        updatedAt: Date.now(),
      });
    }
  }

  async getSettings(): Promise<UserSettings> {
    const saved = await storage.get<Partial<UserSettings>>(STORAGE_KEYS.SETTINGS, {});
    return { ...DEFAULT_SETTINGS, ...saved };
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

  async scanGroups(): Promise<{ groups: GroupConversation[] }> {
    if (this.activeRun) {
      throw new Error('Stop active execution before scanning groups.');
    }

    const settings = await this.getSettings();
    this.abortRequested = false;
    this.activeRun = true;

    try {
      await this.setExecutionState({
        phase: 'scanning',
        isRunning: true,
        message: 'Scanning X Chat inbox for groups…',
        lastError: null,
        startedAt: Date.now(),
      });

      const tab = await this.ensureXTab(X_CHAT_URL);
      if (tab.id == null) throw new Error('No X tab available.');
      if (!String(tab.url ?? '').includes('/i/chat')) {
        await this.navigateTab(tab.id, X_CHAT_URL);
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

      await this.setExecutionState({
        phase: 'idle',
        isRunning: false,
        message: `Found ${data.groups?.length ?? 0} group(s).`,
      });

      return { groups: Object.values(merged) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.setExecutionState({
        phase: 'error',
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
    try {
      const tab = await this.ensureXTab(X_CHAT_URL);
      if (tab.id == null) throw new Error('No X tab available.');

      if (settings.dataSaverEnabled) {
        await dataSaverManager.enable(tab.id);
      }

      await this.queueManager.resetInterruptedItems();

      if (mode === 'start') {
        await this.setExecutionState({
          phase: 'collecting',
          isRunning: true,
          tabId: tab.id,
          startedAt: Date.now(),
          lastError: null,
          message: `Collecting links from ${selectedIds.length} group(s)…`,
        });

        for (const groupId of selectedIds) {
          if (this.abortRequested) break;
          const group = groups[groupId];
          if (!group) continue;

          await this.setExecutionState({
            activeGroupId: groupId,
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

          await this.queueManager.enqueueGroupExtraction(groupId, extracted, settings);
        }
      }

      const processedGroupsInRun = new Set<string>();

      if (!this.abortRequested) {
        await this.setExecutionState({
          phase: 'reposting',
          isRunning: true,
          tabId: tab.id,
          message: 'Processing repost queue…',
        });

        while (!this.abortRequested) {
          const queue = await this.queueManager.getQueue();
          const next = nextPendingItem(queue, selectedIds);
          if (!next) break;

          processedGroupsInRun.add(next.sourceGroupId);
          await this.processSingleItem(tab.id, next.id, settings);

          if (!this.abortRequested) {
            const [minD, maxD] = DELAY_BETWEEN_POSTS_MS[settings.delayLevel] ?? DELAY_BETWEEN_POSTS_MS[3];
            await sleep(randomBetween(minD, maxD));
          }
        }
      }

      if (!this.abortRequested && settings.sendCompletionMessage && processedGroupsInRun.size > 0) {
        await this.trySendCompletionMessages(
          tab.id,
          selectedIds.filter((id) => processedGroupsInRun.has(id)),
          groups,
          settings,
        );
      }

      await this.setExecutionState({
        phase: this.abortRequested ? 'stopped' : 'completed',
        isRunning: false,
        activeGroupId: null,
        activeItemId: null,
        message: this.abortRequested ? 'Execution stopped. Queue preserved.' : 'Execution completed.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.setExecutionState({
        phase: 'error',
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

  private async processSingleItem(tabId: number, itemId: string, settings: UserSettings): Promise<void> {
    const queue = await this.queueManager.getQueue();
    const item = queue[itemId];
    if (!item) return;

    if (!item.tweetId) {
      await this.queueManager.updateItemStatus(item.id, 'NEEDS_ATTENTION', {
        error: 'Shortlink could not be resolved to a valid post.',
        errorCode: 'shortlink-unresolved',
      });
      return;
    }

    await this.queueManager.updateItemStatus(item.id, 'PROCESSING');
    await this.setExecutionState({
      activeItemId: item.id,
      activeGroupId: item.sourceGroupId,
      message: `Reposting ${item.handle ? `@${item.handle}` : item.tweetId}…`,
    });

    try {
      await this.navigateTab(tabId, item.postUrl);
      await this.sendToTab(
        tabId,
        MSG_TYPES.CS_REPOST_POST,
        {
          tweetId: item.tweetId,
          redoReposted: item.interruptedRecovery ? false : settings.redoReposted,
        },
        45_000,
      );

      await this.queueManager.updateItemStatus(item.id, 'COMPLETED');
    } catch (err) {
      if (this.abortRequested) {
        await this.queueManager.updateItemStatus(item.id, 'PENDING');
        return;
      }

      const code = (err as { code?: string })?.code ?? 'repost-error';
      const msg = err instanceof Error ? err.message : String(err);
      const needsAttentionCodes = new Set([
        'unavailable',
        'login',
        'locked',
        'repost-control-missing',
        'repost-state-unknown',
        'repost-confirmation-missing',
        'repost-unconfirmed',
      ]);

      await this.queueManager.updateItemStatus(
        item.id,
        needsAttentionCodes.has(code) ? 'NEEDS_ATTENTION' : 'FAILED',
        { error: msg, errorCode: code, incrementRetry: true },
      );

      if (code === 'login' || code === 'locked') {
        this.abortRequested = true;
      }
    }
  }

  private async trySendCompletionMessages(
    tabId: number,
    selectedIds: string[],
    groups: Record<string, GroupConversation>,
    settings: UserSettings,
  ): Promise<void> {
    const queue = await this.queueManager.getQueue();
    for (const groupId of selectedIds) {
      if (this.abortRequested) break;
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
        activeGroupId: groupId,
        message: `Sending completion message to ${group.name}…`,
      });

      await this.navigateTab(tabId, group.url);
      await this.sendToTab(tabId, MSG_TYPES.CS_SEND_COMPLETION, { text }, 20_000);
    }
  }

  async manualRepost(itemId: string): Promise<{ ok: boolean }> {
    if (this.activeRun) {
      throw new Error('Stop active execution before running a manual repost.');
    }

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
        isRunning: true,
        tabId: tab.id,
        activeItemId: itemId,
        message: 'Running manual repost…',
      });

      await this.processSingleItem(tab.id, itemId, settings);

      await this.setExecutionState({
        phase: 'idle',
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
    await this.setExecutionState({
      phase: 'stopped',
      isRunning: false,
      activeItemId: null,
      message: 'Stopped by user. Queue preserved.',
    });
    return { stopped: true };
  }
}

export const executionManager = new ExecutionManager();
