import { create } from 'zustand';
import {
  DEFAULT_EXECUTION_STATE,
  DEFAULT_PACING_STATE,
  DEFAULT_SETTINGS,
  STORAGE_KEYS,
} from '../shared/constants';
import { createMessage, type MessageResponse, MSG_TYPES, type MsgType } from '../shared/messaging';
import type {
  DiagnosticLogEntry,
  ExecutionSession,
  ExecutionState,
  GroupConfig,
  GroupConversation,
  HistoryEntry,
  PacingState,
  QueueItem,
  UserSettings,
} from '../shared/types';
import { storage } from '../modules/storage';
import { type BetaAuthState, DEFAULT_BETA_AUTH_STATE } from '../modules/beta-auth';
import { validateAndNormalizeSettings } from '../modules/settings';
import { validateGroupConfig } from '../modules/groups/config';

export type DashboardSection =
  | 'overview'
  | 'groups'
  | 'queue'
  | 'history'
  | 'diagnostics'
  | 'settings';

interface DashboardStore {
  initialized: boolean;
  section: DashboardSection;
  groups: Record<string, GroupConversation>;
  selectedGroupIds: string[];
  groupConfigs: Record<string, GroupConfig>;
  queue: Record<string, QueueItem>;
  history: HistoryEntry[];
  sessions: ExecutionSession[];
  logs: DiagnosticLogEntry[];
  settings: UserSettings;
  executionState: ExecutionState;
  pacingState: PacingState;
  betaAuth: BetaAuthState;
  uiNotice: { tone: 'info' | 'success' | 'error'; text: string } | null;

  setSection: (section: DashboardSection) => void;
  setNotice: (notice: DashboardStore['uiNotice']) => void;
  init: () => Promise<() => void>;
  toggleGroup: (groupId: string) => Promise<void>;
  saveGroupConfig: (config: GroupConfig) => Promise<void>;
  resetGroupConfig: (groupId: string) => Promise<void>;
  updateSettings: (patch: Partial<UserSettings>) => Promise<void>;
  sendCommand: <T = unknown>(type: MsgType, payload?: unknown) => Promise<T>;
}

async function sendBg<T>(type: MsgType, payload?: unknown): Promise<T> {
  const res = (await chrome.runtime.sendMessage(createMessage(type, payload))) as MessageResponse<T>;
  if (!res?.ok) {
    throw new Error(res?.error || 'Request failed');
  }
  return res.data as T;
}

export const useDashboardStore = create<DashboardStore>((set, get) => ({
  initialized: false,
  section: 'overview',
  groups: {},
  selectedGroupIds: [],
  groupConfigs: {},
  queue: {},
  history: [],
  sessions: [],
  logs: [],
  settings: DEFAULT_SETTINGS,
  executionState: DEFAULT_EXECUTION_STATE,
  pacingState: DEFAULT_PACING_STATE,
  betaAuth: DEFAULT_BETA_AUTH_STATE,
  uiNotice: null,

  setSection: (section) => set({ section }),
  setNotice: (uiNotice) => set({ uiNotice }),

  init: async () => {
    const [
      groups,
      selectedGroupIds,
      groupConfigs,
      queue,
      history,
      sessions,
      logs,
      savedSettings,
      executionState,
      pacingState,
      betaAuth,
    ] = await Promise.all([
      storage.get<Record<string, GroupConversation>>(STORAGE_KEYS.GROUPS, {}),
      storage.get<string[]>(STORAGE_KEYS.SELECTED_GROUP_IDS, []),
      storage.get<Record<string, GroupConfig>>(STORAGE_KEYS.GROUP_CONFIGS, {}),
      storage.get<Record<string, QueueItem>>(STORAGE_KEYS.QUEUE, {}),
      storage.get<HistoryEntry[]>(STORAGE_KEYS.HISTORY, []),
      storage.get<ExecutionSession[]>(STORAGE_KEYS.SESSIONS, []),
      storage.get<DiagnosticLogEntry[]>(STORAGE_KEYS.LOGS, []),
      storage.get<Partial<UserSettings>>(STORAGE_KEYS.SETTINGS, {}),
      storage.get<ExecutionState>(STORAGE_KEYS.EXECUTION_STATE, DEFAULT_EXECUTION_STATE),
      storage.get<PacingState>(STORAGE_KEYS.PACING_STATE, DEFAULT_PACING_STATE),
      storage.get<BetaAuthState>(STORAGE_KEYS.BETA_AUTH, DEFAULT_BETA_AUTH_STATE),
    ]);

    set({
      initialized: true,
      groups,
      selectedGroupIds,
      groupConfigs,
      queue,
      history,
      sessions,
      logs,
      settings: validateAndNormalizeSettings(savedSettings),
      executionState,
      pacingState,
      betaAuth: { ...DEFAULT_BETA_AUTH_STATE, ...betaAuth },
    });

    const unsub = storage.onChanged((changes) => {
      const patch: Partial<DashboardStore> = {};
      if (changes[STORAGE_KEYS.GROUPS]) {
        patch.groups = (changes[STORAGE_KEYS.GROUPS].newValue as Record<string, GroupConversation>) ?? {};
      }
      if (changes[STORAGE_KEYS.SELECTED_GROUP_IDS]) {
        patch.selectedGroupIds = (changes[STORAGE_KEYS.SELECTED_GROUP_IDS].newValue as string[]) ?? [];
      }
      if (changes[STORAGE_KEYS.GROUP_CONFIGS]) {
        patch.groupConfigs = (changes[STORAGE_KEYS.GROUP_CONFIGS].newValue as Record<string, GroupConfig>) ?? {};
      }
      if (changes[STORAGE_KEYS.QUEUE]) {
        patch.queue = (changes[STORAGE_KEYS.QUEUE].newValue as Record<string, QueueItem>) ?? {};
      }
      if (changes[STORAGE_KEYS.HISTORY]) {
        patch.history = (changes[STORAGE_KEYS.HISTORY].newValue as HistoryEntry[]) ?? [];
      }
      if (changes[STORAGE_KEYS.SESSIONS]) {
        patch.sessions = (changes[STORAGE_KEYS.SESSIONS].newValue as ExecutionSession[]) ?? [];
      }
      if (changes[STORAGE_KEYS.LOGS]) {
        patch.logs = (changes[STORAGE_KEYS.LOGS].newValue as DiagnosticLogEntry[]) ?? [];
      }
      if (changes[STORAGE_KEYS.SETTINGS]) {
        patch.settings = validateAndNormalizeSettings(
          (changes[STORAGE_KEYS.SETTINGS].newValue as Partial<UserSettings>) ?? {},
        );
      }
      if (changes[STORAGE_KEYS.EXECUTION_STATE]) {
        patch.executionState =
          (changes[STORAGE_KEYS.EXECUTION_STATE].newValue as ExecutionState) ?? DEFAULT_EXECUTION_STATE;
      }
      if (changes[STORAGE_KEYS.PACING_STATE]) {
        patch.pacingState =
          (changes[STORAGE_KEYS.PACING_STATE].newValue as PacingState) ?? DEFAULT_PACING_STATE;
      }
      if (changes[STORAGE_KEYS.BETA_AUTH]) {
        patch.betaAuth = {
          ...DEFAULT_BETA_AUTH_STATE,
          ...((changes[STORAGE_KEYS.BETA_AUTH].newValue as Partial<BetaAuthState>) ?? {}),
        };
      }
      if (Object.keys(patch).length > 0) set(patch);
    });

    return unsub;
  },

  toggleGroup: async (groupId) => {
    const curr = get().selectedGroupIds;
    const next = curr.includes(groupId) ? curr.filter((id) => id !== groupId) : [...curr, groupId];
    set({ selectedGroupIds: next });
    await storage.set(STORAGE_KEYS.SELECTED_GROUP_IDS, next);
  },

  saveGroupConfig: async (config) => {
    const checked = validateGroupConfig(config);
    if (!checked.valid) {
      set({ uiNotice: { tone: 'error', text: checked.error ?? 'Invalid group configuration.' } });
      return;
    }
    const next = { ...get().groupConfigs, [config.groupId]: checked.normalized };
    set({ groupConfigs: next, uiNotice: { tone: 'success', text: 'Group settings saved.' } });
    await storage.set(STORAGE_KEYS.GROUP_CONFIGS, next);
  },

  resetGroupConfig: async (groupId) => {
    const next = { ...get().groupConfigs };
    delete next[groupId];
    set({ groupConfigs: next, uiNotice: { tone: 'info', text: 'Group settings reset to global defaults.' } });
    await storage.set(STORAGE_KEYS.GROUP_CONFIGS, next);
  },

  updateSettings: async (patch) => {
    const next = validateAndNormalizeSettings(patch, get().settings);
    set({ settings: next, uiNotice: { tone: 'success', text: 'Settings saved.' } });
    await storage.set(STORAGE_KEYS.SETTINGS, next);
  },

  sendCommand: async <T,>(type: MsgType, payload?: unknown) => {
    set({ uiNotice: null });
    try {
      return await sendBg<T>(type, payload);
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      set({ uiNotice: { tone: 'error', text } });
      throw err;
    }
  },
}));

export { MSG_TYPES };
