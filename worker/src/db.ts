import { generateOpaqueToken, sha256Hex } from './crypto';

export interface D1PreparedLike {
  bind(...values: unknown[]): D1PreparedLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean; meta: { changes?: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedLike;
}

export interface BetaAuthConfig {
  maxActiveTesters: number;
  accessTtlMs: number;
  betaDurationMs: number;
}

export class BetaApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 10;

export class BetaAuthService {
  constructor(
    private readonly db: D1DatabaseLike,
    private readonly config: BetaAuthConfig = {
      maxActiveTesters: 20,
      accessTtlMs: 15 * 60 * 1000,
      betaDurationMs: 30 * 24 * 60 * 60 * 1000,
    },
  ) {}

  private async enforceRateLimit(rateKey: string, now: number): Promise<void> {
    const existing = await this.db
      .prepare('SELECT key, count, window_start FROM rate_limits WHERE key = ?')
      .bind(rateKey)
      .first<{ key: string; count: number; window_start: number }>();

    if (!existing || now - existing.window_start >= RATE_LIMIT_WINDOW_MS) {
      await this.db
        .prepare(
          'INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, window_start = excluded.window_start',
        )
        .bind(rateKey, now)
        .run();
      return;
    }

    if (existing.count >= RATE_LIMIT_MAX_ATTEMPTS) {
      throw new BetaApiError(429, 'RATE_LIMITED', 'Too many activation attempts. Please try again later.');
    }

    await this.db
      .prepare('UPDATE rate_limits SET count = count + 1 WHERE key = ?')
      .bind(rateKey)
      .run();
  }

  async activate(
    params: { activationCode: string; installationId: string; rateKey?: string },
    now = Date.now(),
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    accessExpiresAt: number;
    expiresAt: number;
    testerId: string;
  }> {
    const code = params.activationCode.trim();
    const installationId = params.installationId.trim();

    if (!code || code.length < 8 || code.length > 128) {
      throw new BetaApiError(400, 'INVALID_INPUT', 'Invalid activation request.');
    }
    if (!UUID_RE.test(installationId)) {
      throw new BetaApiError(400, 'INVALID_INSTALLATION', 'Invalid installation identifier.');
    }

    await this.enforceRateLimit(`act:${params.rateKey ?? installationId}`, now);

    const codeHash = await sha256Hex(code);
    const codeRow = await this.db
      .prepare('SELECT id, status FROM activation_codes WHERE code_hash = ?')
      .bind(codeHash)
      .first<{ id: string; status: string }>();

    if (!codeRow || codeRow.status !== 'unused') {
      throw new BetaApiError(403, 'ACTIVATION_REJECTED', 'Invalid or unavailable activation code.');
    }

    const activeCountRow = await this.db
      .prepare("SELECT COUNT(*) AS cnt FROM testers WHERE status = 'active' AND expires_at > ?")
      .bind(now)
      .first<{ cnt: number }>();

    if ((activeCountRow?.cnt ?? 0) >= this.config.maxActiveTesters) {
      throw new BetaApiError(403, 'TESTER_LIMIT_REACHED', 'Maximum active beta tester limit reached.');
    }

    const testerId = crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    const expiresAt = now + this.config.betaDurationMs;
    const accessExpiresAt = now + this.config.accessTtlMs;

    // Atomically consume the activation code before creating tester/session
    // (Set tester_id after inserting into testers to satisfy D1 foreign key constraints)
    const consumeRes = await this.db
      .prepare(
        "UPDATE activation_codes SET status = 'consumed', consumed_at = ? WHERE id = ? AND status = 'unused'",
      )
      .bind(now, codeRow.id)
      .run();

    if ((consumeRes.meta?.changes ?? 0) !== 1) {
      throw new BetaApiError(403, 'ACTIVATION_REJECTED', 'Invalid or unavailable activation code.');
    }

    await this.db
      .prepare(
        "INSERT INTO testers (id, status, activated_at, expires_at, created_at, revoked_at) VALUES (?, 'active', ?, ?, ?, NULL)",
      )
      .bind(testerId, now, expiresAt, now)
      .run();

    await this.db
      .prepare('UPDATE activation_codes SET tester_id = ? WHERE id = ?')
      .bind(testerId, codeRow.id)
      .run();

    const accessToken = generateOpaqueToken(32);
    const refreshToken = generateOpaqueToken(32);
    const [installationIdHash, accessTokenHash, refreshTokenHash] = await Promise.all([
      sha256Hex(installationId),
      sha256Hex(accessToken),
      sha256Hex(refreshToken),
    ]);

    await this.db
      .prepare(
        `INSERT INTO sessions (
          id, tester_id, installation_id_hash, access_token_hash, refresh_token_hash,
          access_expires_at, refresh_expires_at, created_at, last_validated_at, revoked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .bind(
        sessionId,
        testerId,
        installationIdHash,
        accessTokenHash,
        refreshTokenHash,
        accessExpiresAt,
        expiresAt,
        now,
        now,
      )
      .run();

    return {
      accessToken,
      refreshToken,
      accessExpiresAt,
      expiresAt,
      testerId,
    };
  }

  async validate(
    params: { accessToken: string },
    now = Date.now(),
  ): Promise<{ authorized: true; expiresAt: number; accessExpiresAt: number }> {
    const token = params.accessToken.trim();
    if (!token) {
      throw new BetaApiError(401, 'UNAUTHORIZED', 'Missing access token.');
    }

    const tokenHash = await sha256Hex(token);
    const row = await this.db
      .prepare(
        `SELECT s.id AS session_id, s.access_expires_at, s.revoked_at AS session_revoked_at,
                t.status AS tester_status, t.expires_at AS tester_expires_at, t.revoked_at AS tester_revoked_at
         FROM sessions s
         JOIN testers t ON t.id = s.tester_id
         WHERE s.access_token_hash = ?`,
      )
      .bind(tokenHash)
      .first<{
        session_id: string;
        access_expires_at: number;
        session_revoked_at: number | null;
        tester_status: string;
        tester_expires_at: number;
        tester_revoked_at: number | null;
      }>();

    if (!row || row.session_revoked_at !== null) {
      throw new BetaApiError(401, 'SESSION_REVOKED', 'Session is invalid or revoked.');
    }
    if (row.tester_status !== 'active' || row.tester_revoked_at !== null) {
      throw new BetaApiError(403, 'TESTER_REVOKED', 'Beta tester access has been revoked.');
    }
    if (row.tester_expires_at <= now) {
      throw new BetaApiError(403, 'BETA_EXPIRED', 'Beta access has expired.');
    }
    if (row.access_expires_at <= now) {
      throw new BetaApiError(401, 'TOKEN_EXPIRED', 'Access token has expired.');
    }

    await this.db
      .prepare('UPDATE sessions SET last_validated_at = ? WHERE id = ?')
      .bind(now, row.session_id)
      .run();

    return {
      authorized: true,
      expiresAt: row.tester_expires_at,
      accessExpiresAt: row.access_expires_at,
    };
  }

  async refresh(
    params: { refreshToken: string },
    now = Date.now(),
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    accessExpiresAt: number;
    expiresAt: number;
  }> {
    const token = params.refreshToken.trim();
    if (!token) {
      throw new BetaApiError(401, 'UNAUTHORIZED', 'Missing refresh token.');
    }

    const oldRefreshHash = await sha256Hex(token);
    const row = await this.db
      .prepare(
        `SELECT s.id AS session_id, s.refresh_expires_at, s.revoked_at AS session_revoked_at,
                t.status AS tester_status, t.expires_at AS tester_expires_at, t.revoked_at AS tester_revoked_at
         FROM sessions s
         JOIN testers t ON t.id = s.tester_id
         WHERE s.refresh_token_hash = ?`,
      )
      .bind(oldRefreshHash)
      .first<{
        session_id: string;
        refresh_expires_at: number;
        session_revoked_at: number | null;
        tester_status: string;
        tester_expires_at: number;
        tester_revoked_at: number | null;
      }>();

    if (!row || row.session_revoked_at !== null) {
      throw new BetaApiError(401, 'REFRESH_INVALID', 'Refresh token is invalid or revoked.');
    }
    if (row.tester_status !== 'active' || row.tester_revoked_at !== null) {
      throw new BetaApiError(403, 'TESTER_REVOKED', 'Beta tester access has been revoked.');
    }
    if (row.tester_expires_at <= now || row.refresh_expires_at <= now) {
      throw new BetaApiError(403, 'BETA_EXPIRED', 'Beta access has expired.');
    }

    const newAccessToken = generateOpaqueToken(32);
    const newRefreshToken = generateOpaqueToken(32);
    const [newAccessHash, newRefreshHash] = await Promise.all([
      sha256Hex(newAccessToken),
      sha256Hex(newRefreshToken),
    ]);
    const accessExpiresAt = Math.min(now + this.config.accessTtlMs, row.tester_expires_at);

    // Atomic rotation prevents reuse of old refresh token
    const rotateRes = await this.db
      .prepare(
        `UPDATE sessions
         SET access_token_hash = ?, refresh_token_hash = ?, access_expires_at = ?, last_validated_at = ?
         WHERE id = ? AND refresh_token_hash = ? AND revoked_at IS NULL`,
      )
      .bind(newAccessHash, newRefreshHash, accessExpiresAt, now, row.session_id, oldRefreshHash)
      .run();

    if ((rotateRes.meta?.changes ?? 0) !== 1) {
      throw new BetaApiError(401, 'REFRESH_REUSED', 'Refresh token has already been rotated.');
    }

    return {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      accessExpiresAt,
      expiresAt: row.tester_expires_at,
    };
  }

  async deactivate(params: { refreshToken: string }, now = Date.now()): Promise<{ deactivated: true }> {
    const token = params.refreshToken.trim();
    if (!token) {
      throw new BetaApiError(400, 'INVALID_INPUT', 'Missing refresh token.');
    }

    const refreshHash = await sha256Hex(token);
    await this.db
      .prepare('UPDATE sessions SET revoked_at = ? WHERE refresh_token_hash = ? AND revoked_at IS NULL')
      .bind(now, refreshHash)
      .run();

    return { deactivated: true };
  }

  // --- Admin operations (protected by ADMIN_SECRET in Worker router) ---

  async adminCreateCode(codeHash: string, now = Date.now()): Promise<{ id: string; createdAt: number }> {
    if (!/^[0-9a-f]{64}$/i.test(codeHash)) {
      throw new BetaApiError(400, 'INVALID_INPUT', 'Expected SHA-256 hex codeHash.');
    }

    const activeCount = await this.db
      .prepare("SELECT COUNT(*) AS cnt FROM testers WHERE status = 'active' AND expires_at > ?")
      .bind(now)
      .first<{ cnt: number }>();

    if ((activeCount?.cnt ?? 0) >= this.config.maxActiveTesters) {
      throw new BetaApiError(403, 'TESTER_LIMIT_REACHED', 'Maximum active beta tester limit (20) reached.');
    }

    const id = crypto.randomUUID();
    await this.db
      .prepare("INSERT INTO activation_codes (id, code_hash, status, created_at) VALUES (?, ?, 'unused', ?)")
      .bind(id, codeHash.toLowerCase(), now)
      .run();

    return { id, createdAt: now };
  }

  async adminListTesters(): Promise<unknown[]> {
    const res = await this.db
      .prepare(
        `SELECT t.id, t.status, t.activated_at, t.expires_at, t.created_at, t.revoked_at,
                (SELECT COUNT(*) FROM sessions s WHERE s.tester_id = t.id AND s.revoked_at IS NULL) AS active_sessions
         FROM testers t
         ORDER BY t.created_at DESC`,
      )
      .all();
    return res.results;
  }

  async adminInspectTester(
    testerId: string,
  ): Promise<{ tester: Record<string, unknown>; sessions: Record<string, unknown>[] }> {
    const tester = await this.db
      .prepare('SELECT id, status, activated_at, expires_at, created_at, revoked_at FROM testers WHERE id = ?')
      .bind(testerId)
      .first<Record<string, unknown>>();
    if (!tester) {
      throw new BetaApiError(404, 'NOT_FOUND', 'Tester not found.');
    }
    const sessions = await this.db
      .prepare(
        'SELECT id, access_expires_at, refresh_expires_at, created_at, last_validated_at, revoked_at FROM sessions WHERE tester_id = ? ORDER BY created_at DESC',
      )
      .bind(testerId)
      .all();
    return { tester, sessions: sessions.results };
  }

  async adminRevokeTester(testerId: string, now = Date.now()): Promise<{ revoked: true }> {
    const res = await this.db
      .prepare("UPDATE testers SET status = 'revoked', revoked_at = ? WHERE id = ? AND status = 'active'")
      .bind(now, testerId)
      .run();
    if ((res.meta?.changes ?? 0) === 0) {
      throw new BetaApiError(404, 'NOT_FOUND', 'Active tester not found.');
    }
    await this.db
      .prepare('UPDATE sessions SET revoked_at = ? WHERE tester_id = ? AND revoked_at IS NULL')
      .bind(now, testerId)
      .run();
    return { revoked: true };
  }

  async adminRevokeCode(codeId: string): Promise<{ revoked: true }> {
    const res = await this.db
      .prepare("UPDATE activation_codes SET status = 'revoked' WHERE id = ? AND status = 'unused'")
      .bind(codeId)
      .run();
    if ((res.meta?.changes ?? 0) === 0) {
      throw new BetaApiError(404, 'NOT_FOUND', 'Unused activation code not found.');
    }
    return { revoked: true };
  }
}
