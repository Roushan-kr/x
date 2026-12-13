import { BETA_API_BASE_URL, STORAGE_KEYS } from '../../shared/constants';
import { storage, type StorageAdapter } from '../storage';

export type BetaAuthStatus = 'unactivated' | 'active' | 'expired' | 'revoked' | 'error';

export interface BetaAuthState {
  installationId: string | null;
  status: BetaAuthStatus;
  accessToken: string | null;
  refreshToken: string | null;
  accessExpiresAt: number | null;
  expiresAt: number | null;
  lastValidatedAt: number | null;
  lastError: string | null;
  apiBaseUrl: string;
}

export const DEFAULT_BETA_AUTH_STATE: BetaAuthState = {
  installationId: null,
  status: 'unactivated',
  accessToken: null,
  refreshToken: null,
  accessExpiresAt: null,
  expiresAt: null,
  lastValidatedAt: null,
  lastError: null,
  apiBaseUrl: BETA_API_BASE_URL,
};

export interface AuthCheckResult {
  authorized: boolean;
  reason?: 'NOT_ACTIVATED' | 'EXPIRED' | 'REVOKED' | 'OFFLINE' | 'INVALID';
  message?: string;
  expiresAt?: number | null;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class BetaAuthManager {
  constructor(
    private readonly store: StorageAdapter = storage,
    private readonly fetchFn: FetchLike = (...args) => globalThis.fetch(...args),
  ) {}

  async getState(): Promise<BetaAuthState> {
    const saved = await this.store.get<Partial<BetaAuthState>>(STORAGE_KEYS.BETA_AUTH, {});
    return {
      ...DEFAULT_BETA_AUTH_STATE,
      ...saved,
      apiBaseUrl: saved?.apiBaseUrl || BETA_API_BASE_URL,
    };
  }

  async setApiBaseUrl(url: string): Promise<BetaAuthState> {
    const clean = url.trim().replace(/\/+$/, '');
    if (!clean.startsWith('https://') && !clean.startsWith('http://127.0.0.1') && !clean.startsWith('http://localhost')) {
      throw new Error('Beta API URL must use HTTPS.');
    }
    const curr = await this.getState();
    const next: BetaAuthState = { ...curr, apiBaseUrl: clean };
    await this.store.set(STORAGE_KEYS.BETA_AUTH, next);
    return next;
  }

  async getOrCreateInstallationId(): Promise<string> {
    const curr = await this.getState();
    if (curr.installationId) return curr.installationId;
    const id = crypto.randomUUID();
    await this.store.set(STORAGE_KEYS.BETA_AUTH, { ...curr, installationId: id });
    return id;
  }

  private async postJson<T>(baseUrl: string, path: string, body: unknown): Promise<{ status: number; data: T & { ok?: boolean; code?: string; error?: string } }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await this.fetchFn(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; code?: string; error?: string };
      return { status: res.status, data };
    } finally {
      clearTimeout(timer);
    }
  }

  async activate(activationCode: string): Promise<BetaAuthState> {
    const code = activationCode.trim();
    if (!code) {
      throw new Error('Please enter your beta activation code.');
    }

    const installationId = await this.getOrCreateInstallationId();
    const curr = await this.getState();

    let res;
    try {
      res = await this.postJson<{
        accessToken: string;
        refreshToken: string;
        accessExpiresAt: number;
        expiresAt: number;
      }>(curr.apiBaseUrl, '/api/v1/activate', { activationCode: code, installationId });
    } catch {
      const errState: BetaAuthState = {
        ...curr,
        lastError: 'Network error: unable to reach authorization server.',
      };
      await this.store.set(STORAGE_KEYS.BETA_AUTH, errState);
      throw new Error('Network error: unable to reach authorization server.');
    }

    if (res.status !== 200 || !res.data.ok) {
      const msg = res.data.error || 'Invalid or unavailable activation code.';
      const errState: BetaAuthState = { ...curr, lastError: msg };
      await this.store.set(STORAGE_KEYS.BETA_AUTH, errState);
      throw new Error(msg);
    }

    const next: BetaAuthState = {
      ...curr,
      installationId,
      status: 'active',
      accessToken: res.data.accessToken,
      refreshToken: res.data.refreshToken,
      accessExpiresAt: res.data.accessExpiresAt,
      expiresAt: res.data.expiresAt,
      lastValidatedAt: Date.now(),
      lastError: null,
    };
    await this.store.set(STORAGE_KEYS.BETA_AUTH, next);
    return next;
  }

  async deactivate(): Promise<BetaAuthState> {
    const curr = await this.getState();
    if (curr.refreshToken) {
      await this.postJson(curr.apiBaseUrl, '/api/v1/deactivate', {
        refreshToken: curr.refreshToken,
      }).catch(() => undefined);
    }

    const next: BetaAuthState = {
      ...curr,
      status: 'unactivated',
      accessToken: null,
      refreshToken: null,
      accessExpiresAt: null,
      expiresAt: null,
      lastValidatedAt: null,
      lastError: null,
    };
    await this.store.set(STORAGE_KEYS.BETA_AUTH, next);
    return next;
  }

  /**
   * Validates beta authorization with the Worker, automatically rotating refresh tokens
   * when the short-lived access token is expired or near expiry.
   * Fails closed on missing/revoked/expired/offline states.
   */
  async ensureAuthorized(now = Date.now()): Promise<AuthCheckResult> {
    const curr = await this.getState();

    if (!curr.accessToken || !curr.refreshToken || curr.status === 'unactivated') {
      return {
        authorized: false,
        reason: 'NOT_ACTIVATED',
        message: 'Beta access is not activated. Enter an activation code to continue.',
      };
    }

    if (curr.expiresAt != null && curr.expiresAt <= now) {
      await this.store.set(STORAGE_KEYS.BETA_AUTH, {
        ...curr,
        status: 'expired',
        accessToken: null,
        refreshToken: null,
        lastError: 'Your 30-day beta access has expired.',
      });
      return {
        authorized: false,
        reason: 'EXPIRED',
        message: 'Your 30-day beta access has expired.',
      };
    }

    // Try refresh directly if access token is expired or within 60s of expiring
    if (curr.accessExpiresAt != null && curr.accessExpiresAt <= now + 60_000) {
      return this.tryRefresh(curr, now);
    }

    try {
      const res = await this.postJson<{ authorized: boolean; expiresAt: number; accessExpiresAt: number }>(
        curr.apiBaseUrl,
        '/api/v1/validate',
        { accessToken: curr.accessToken },
      );

      if (res.status === 200 && res.data.ok && res.data.authorized) {
        await this.store.set(STORAGE_KEYS.BETA_AUTH, {
          ...curr,
          status: 'active',
          expiresAt: res.data.expiresAt,
          accessExpiresAt: res.data.accessExpiresAt,
          lastValidatedAt: now,
          lastError: null,
        });
        return { authorized: true, expiresAt: res.data.expiresAt };
      }

      if (res.data.code === 'TOKEN_EXPIRED') {
        return this.tryRefresh(curr, now);
      }

      const isExpired = res.data.code === 'BETA_EXPIRED';
      const status: BetaAuthStatus = isExpired ? 'expired' : 'revoked';
      const msg = res.data.error || 'Beta authorization is no longer valid.';
      await this.store.set(STORAGE_KEYS.BETA_AUTH, {
        ...curr,
        status,
        accessToken: null,
        refreshToken: null,
        lastError: msg,
      });
      return {
        authorized: false,
        reason: isExpired ? 'EXPIRED' : 'REVOKED',
        message: msg,
      };
    } catch {
      return {
        authorized: false,
        reason: 'OFFLINE',
        message: 'Offline or network error: cannot verify beta authorization.',
      };
    }
  }

  private async tryRefresh(curr: BetaAuthState, now: number): Promise<AuthCheckResult> {
    if (!curr.refreshToken) {
      return {
        authorized: false,
        reason: 'NOT_ACTIVATED',
        message: 'Session expired. Please activate again.',
      };
    }

    try {
      const res = await this.postJson<{
        accessToken: string;
        refreshToken: string;
        accessExpiresAt: number;
        expiresAt: number;
      }>(curr.apiBaseUrl, '/api/v1/refresh', { refreshToken: curr.refreshToken });

      if (res.status === 200 && res.data.ok) {
        await this.store.set(STORAGE_KEYS.BETA_AUTH, {
          ...curr,
          status: 'active',
          accessToken: res.data.accessToken,
          refreshToken: res.data.refreshToken,
          accessExpiresAt: res.data.accessExpiresAt,
          expiresAt: res.data.expiresAt,
          lastValidatedAt: now,
          lastError: null,
        });
        return { authorized: true, expiresAt: res.data.expiresAt };
      }

      const isExpired = res.data.code === 'BETA_EXPIRED';
      const msg = res.data.error || 'Beta session could not be renewed.';
      await this.store.set(STORAGE_KEYS.BETA_AUTH, {
        ...curr,
        status: isExpired ? 'expired' : 'revoked',
        accessToken: null,
        refreshToken: null,
        lastError: msg,
      });
      return {
        authorized: false,
        reason: isExpired ? 'EXPIRED' : 'REVOKED',
        message: msg,
      };
    } catch {
      return {
        authorized: false,
        reason: 'OFFLINE',
        message: 'Offline or network error: cannot renew beta session.',
      };
    }
  }
}

export const betaAuthManager = new BetaAuthManager();
