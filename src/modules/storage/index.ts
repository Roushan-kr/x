export type StorageChangeListener = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>) => void;

export interface StorageAdapter {
  get<T>(key: string, fallback: T): Promise<T>;
  set<T>(key: string, value: T): Promise<void>;
  update<T>(key: string, updater: (current: T) => T, fallback: T): Promise<T>;
  remove(key: string): Promise<void>;
  onChanged?(listener: StorageChangeListener): () => void;
}

/**
 * Serialized chrome.storage.local adapter with per-key read-modify-write locking.
 */
export class ChromeLocalStorageAdapter implements StorageAdapter {
  private readonly locks = new Map<string, Promise<unknown>>();

  private get area(): chrome.storage.StorageArea {
    if (!globalThis.chrome?.storage?.local) {
      throw new Error('chrome.storage.local is unavailable');
    }
    return chrome.storage.local;
  }

  async get<T>(key: string, fallback: T): Promise<T> {
    const result = await this.area.get([key]);
    return result[key] === undefined ? fallback : (result[key] as T);
  }

  async set<T>(key: string, value: T): Promise<void> {
    await this.area.set({ [key]: value });
  }

  update<T>(key: string, updater: (current: T) => T, fallback: T): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        const current = await this.get<T>(key, fallback);
        const updated = updater(current);
        await this.set(key, updated);
        return updated;
      });

    this.locks.set(key, next);
    void next.finally(() => {
      if (this.locks.get(key) === next) {
        this.locks.delete(key);
      }
    });

    return next;
  }

  async remove(key: string): Promise<void> {
    await this.area.remove([key]);
  }

  onChanged(listener: StorageChangeListener): () => void {
    const handler = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName !== 'local') return;
      listener(changes);
    };
    chrome.storage.onChanged.addListener(handler);
    return () => chrome.storage.onChanged.removeListener(handler);
  }
}

/**
 * In-memory StorageAdapter for unit tests and offline simulation.
 */
export class InMemoryStorageAdapter implements StorageAdapter {
  private readonly store = new Map<string, unknown>();
  private readonly listeners = new Set<StorageChangeListener>();

  async get<T>(key: string, fallback: T): Promise<T> {
    if (!this.store.has(key)) return fallback;
    return structuredClone(this.store.get(key)) as T;
  }

  async set<T>(key: string, value: T): Promise<void> {
    const oldValue = this.store.get(key);
    const cloned = structuredClone(value);
    this.store.set(key, cloned);
    for (const listener of this.listeners) {
      listener({ [key]: { oldValue, newValue: cloned } });
    }
  }

  async update<T>(key: string, updater: (current: T) => T, fallback: T): Promise<T> {
    const current = await this.get<T>(key, fallback);
    const updated = updater(current);
    await this.set(key, updated);
    return updated;
  }

  async remove(key: string): Promise<void> {
    const oldValue = this.store.get(key);
    this.store.delete(key);
    for (const listener of this.listeners) {
      listener({ [key]: { oldValue, newValue: undefined } });
    }
  }

  onChanged(listener: StorageChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export const storage = new ChromeLocalStorageAdapter();
