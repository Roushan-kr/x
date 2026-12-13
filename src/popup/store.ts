import { create } from 'zustand';
import {
  DEFAULT_EXECUTION_STATE,
  DEFAULT_SETTINGS,
  STORAGE_KEYS,
} from '../shared/constants';
import { createMessage, type MessageResponse, MSG_TYPES, type MsgType } from '../shared/messaging';
import type {
  ExecutionState,
  GroupConversation,
  QueueItem,
  UserSettings,
} from '../shared/types';
import { storage } from '../modules/storage';
import { type BetaAuthState, DEFAULT_BETA_AUTH_STATE } from '../modules/beta-auth';

export type PopupTab = 'groups' | 'queue' | 'attention' | 'settings';

interface PopupStore {
  initialized: boolean;
  activeTab: PopupTab;
  groups: Record<string, GroupConversation>;
  selectedGroupIds: string[];
  queue: Record<string, QueueItem>;
  settings: UserSettings;
  executionState: ExecutionState;
  betaAuth: BetaAuthState;
  uiError: string | null;

  setActiveTab: (tab: PopupTab) => void;
  setUiError: (error: string | null) => void;
  init: () => Promise<() => void>;
  toggleGroup: (groupId: string) => Promise<void>;
  selectAllGroups: (select: boolean) => Promise<void>;
  updateSettings: (patch: Partial<UserSettings>) => Promise<void>;
  sendCommand: <T = unknown>(type: MsgType, payload?: unknown) => Promise<T>;
}

async function sendBg<T>(type: MsgType, payload?: unknown): Promise<T> {
  const res = (await chrome.runtime.sendMessage(createMessage(type, payload))) as MessageResponse<T>;
  if (!res?.ok) {
    throw new Error(res?.error || 'Background request failed');
  }
  return res.data as T;
}

export const usePopupStore = create<PopupStore>((set, get) => ({
  initialized: false,
  activeTab: 'groups',
  groups: {},
  selectedGroupIds: [],
  queue: {},
  settings: DEFAULT_SETTINGS,
  executionState: DEFAULT_EXECUTION_STATE,
  betaAuth: DEFAULT_BETA_AUTH_STATE,
  uiError: null,

  setActiveTab: (tab) => set({ activeTab: tab }),
  setUiError: (uiError) => set({ uiError }),

  init: async () => {
    const [groups, selectedGroupIds, queue, savedSettings, executionState, betaAuth] = await Promise.all([
      storage.get<Record<string, GroupConversation>>(STORAGE_KEYS.GROUPS, {}),
      storage.get<string[]>(STORAGE_KEYS.SELECTED_GROUP_IDS, []),
      storage.get<Record<string, QueueItem>>(STORAGE_KEYS.QUEUE, {}),
      storage.get<Partial<UserSettings>>(STORAGE_KEYS.SETTINGS, {}),
      storage.get<ExecutionState>(STORAGE_KEYS.EXECUTION_STATE, DEFAULT_EXECUTION_STATE),
      storage.get<BetaAuthState>(STORAGE_KEYS.BETA_AUTH, DEFAULT_BETA_AUTH_STATE),
    ]);

    set({
      initialized: true,
      groups,
      selectedGroupIds,
      queue,
      settings: { ...DEFAULT_SETTINGS, ...savedSettings },
      executionState,
      betaAuth: { ...DEFAULT_BETA_AUTH_STATE, ...betaAuth },
    });

    const unsub = storage.onChanged((changes) => {
      const patch: Partial<PopupStore> = {};
      if (changes[STORAGE_KEYS.GROUPS]) {
        patch.groups = (changes[STORAGE_KEYS.GROUPS].newValue as Record<string, GroupConversation>) ?? {};
      }
      if (changes[STORAGE_KEYS.SELECTED_GROUP_IDS]) {
        patch.selectedGroupIds = (changes[STORAGE_KEYS.SELECTED_GROUP_IDS].newValue as string[]) ?? [];
      }
      if (changes[STORAGE_KEYS.QUEUE]) {
        patch.queue = (changes[STORAGE_KEYS.QUEUE].newValue as Record<string, QueueItem>) ?? {};
      }
      if (changes[STORAGE_KEYS.SETTINGS]) {
        patch.settings = {
          ...DEFAULT_SETTINGS,
          ...((changes[STORAGE_KEYS.SETTINGS].newValue as Partial<UserSettings>) ?? {}),
        };
      }
      if (changes[STORAGE_KEYS.EXECUTION_STATE]) {
        patch.executionState =
          (changes[STORAGE_KEYS.EXECUTION_STATE].newValue as ExecutionState) ?? DEFAULT_EXECUTION_STATE;
      }
      if (changes[STORAGE_KEYS.BETA_AUTH]) {
        patch.betaAuth = {
          ...DEFAULT_BETA_AUTH_STATE,
          ...((changes[STORAGE_KEYS.BETA_AUTH].newValue as Partial<BetaAuthState>) ?? {}),
        };
      }
      if (Object.keys(patch).length > 0) {
        set(patch);
      }
    });

    return unsub;
  },

  toggleGroup: async (groupId) => {
    const current = get().selectedGroupIds;
    const next = current.includes(groupId)
      ? current.filter((id) => id !== groupId)
      : [...current, groupId];
    set({ selectedGroupIds: next });
    await storage.set(STORAGE_KEYS.SELECTED_GROUP_IDS, next);
  },

  selectAllGroups: async (select) => {
    const groups = get().groups;
    const next = select
      ? Object.values(groups)
          .filter((g) => !g.unavailable)
          .map((g) => g.id)
      : [];
    set({ selectedGroupIds: next });
    await storage.set(STORAGE_KEYS.SELECTED_GROUP_IDS, next);
  },

  updateSettings: async (patch) => {
    const next = { ...get().settings, ...patch };
    set({ settings: next });
    await storage.set(STORAGE_KEYS.SETTINGS, next);
  },

  sendCommand: async <T,>(type: MsgType, payload?: unknown) => {
    set({ uiError: null });
    try {
      return await sendBg<T>(type, payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ uiError: msg });
      throw err;
    }
  },
}));

export { MSG_TYPES };
