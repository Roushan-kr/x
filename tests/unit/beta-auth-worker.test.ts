import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../../worker/src/crypto';
import { BetaAuthService, type D1DatabaseLike, type D1PreparedLike } from '../../worker/src/db';
import { handleWorkerRequest, type WorkerEnv } from '../../worker/src/index';

interface Row {
  [key: string]: unknown;
}

/**
 * Lightweight in-memory D1 SQL mock supporting the exact queries used by BetaAuthService,
 * including atomic conditional UPDATEs and COUNT(*).
 */
class MockD1Database implements D1DatabaseLike {
  testers: Row[] = [];
  activation_codes: Row[] = [];
  sessions: Row[] = [];
  rate_limits: Row[] = [];

  prepare(query: string): D1PreparedLike {
    const db = this;
    let bound: unknown[] = [];

    const stmt: D1PreparedLike = {
      bind(...values: unknown[]) {
        bound = values;
        return stmt;
      },
      async first<T = Row>() {
        const res = await stmt.all<T>();
        return res.results[0] ?? null;
      },
      async all<T = Row>() {
        const q = query.replace(/\s+/g, ' ').trim();

        if (q.startsWith('SELECT key, count, window_start FROM rate_limits')) {
          const row = db.rate_limits.find((r) => r.key === bound[0]);
          return { results: (row ? [row] : []) as T[] };
        }
        if (q.startsWith('SELECT id, status FROM activation_codes WHERE code_hash = ?')) {
          const row = db.activation_codes.find((r) => r.code_hash === bound[0]);
          return { results: (row ? [{ id: row.id, status: row.status }] : []) as T[] };
        }
        if (q.startsWith("SELECT COUNT(*) AS cnt FROM testers WHERE status = 'active' AND expires_at > ?")) {
          const now = Number(bound[0]);
          const cnt = db.testers.filter((t) => t.status === 'active' && Number(t.expires_at) > now).length;
          return { results: [{ cnt }] as T[] };
        }
        if (q.includes('FROM sessions s JOIN testers t ON t.id = s.tester_id WHERE s.access_token_hash = ?')) {
          const s = db.sessions.find((x) => x.access_token_hash === bound[0]);
          const t = s ? db.testers.find((y) => y.id === s.tester_id) : null;
          if (!s || !t) return { results: [] };
          return {
            results: [
              {
                session_id: s.id,
                access_expires_at: s.access_expires_at,
                session_revoked_at: s.revoked_at,
                tester_status: t.status,
                tester_expires_at: t.expires_at,
                tester_revoked_at: t.revoked_at,
              },
            ] as T[],
          };
        }
        if (q.includes('FROM sessions s JOIN testers t ON t.id = s.tester_id WHERE s.refresh_token_hash = ?')) {
          const s = db.sessions.find((x) => x.refresh_token_hash === bound[0]);
          const t = s ? db.testers.find((y) => y.id === s.tester_id) : null;
          if (!s || !t) return { results: [] };
          return {
            results: [
              {
                session_id: s.id,
                refresh_expires_at: s.refresh_expires_at,
                session_revoked_at: s.revoked_at,
                tester_status: t.status,
                tester_expires_at: t.expires_at,
                tester_revoked_at: t.revoked_at,
              },
            ] as T[],
          };
        }
        if (q.includes('FROM testers t ORDER BY t.created_at DESC')) {
          const results = db.testers
            .slice()
            .sort((a, b) => Number(b.created_at) - Number(a.created_at))
            .map((t) => ({
              ...t,
              active_sessions: db.sessions.filter((s) => s.tester_id === t.id && s.revoked_at === null).length,
            }));
          return { results: results as T[] };
        }
        if (q.startsWith('SELECT id, status, activated_at, expires_at, created_at, revoked_at FROM testers WHERE id = ?')) {
          const t = db.testers.find((x) => x.id === bound[0]);
          return { results: (t ? [t] : []) as T[] };
        }
        if (q.startsWith('SELECT id, access_expires_at, refresh_expires_at')) {
          const rows = db.sessions.filter((s) => s.tester_id === bound[0]);
          return { results: rows as T[] };
        }

        return { results: [] };
      },
      async run() {
        const q = query.replace(/\s+/g, ' ').trim();

        if (q.startsWith('INSERT INTO rate_limits')) {
          const existing = db.rate_limits.find((r) => r.key === bound[0]);
          if (existing) {
            existing.count = 1;
            existing.window_start = bound[1];
          } else {
            db.rate_limits.push({ key: bound[0], count: 1, window_start: bound[1] });
          }
          return { success: true, meta: { changes: 1 } };
        }
        if (q.startsWith('UPDATE rate_limits SET count = count + 1')) {
          const existing = db.rate_limits.find((r) => r.key === bound[0]);
          if (existing) existing.count = Number(existing.count) + 1;
          return { success: true, meta: { changes: existing ? 1 : 0 } };
        }
        if (q.startsWith('INSERT INTO activation_codes')) {
          db.activation_codes.push({
            id: bound[0],
            code_hash: bound[1],
            status: 'unused',
            created_at: bound[2],
            consumed_at: null,
            tester_id: null,
          });
          return { success: true, meta: { changes: 1 } };
        }
        if (q.startsWith("UPDATE activation_codes SET status = 'consumed'")) {
          const row = db.activation_codes.find((c) => c.id === bound[1] && c.status === 'unused');
          if (!row) return { success: true, meta: { changes: 0 } };
          row.status = 'consumed';
          row.consumed_at = bound[0];
          return { success: true, meta: { changes: 1 } };
        }
        if (q.startsWith('UPDATE activation_codes SET tester_id = ?')) {
          const row = db.activation_codes.find((c) => c.id === bound[1]);
          if (row) row.tester_id = bound[0];
          return { success: true, meta: { changes: row ? 1 : 0 } };
        }
        if (q.startsWith("UPDATE activation_codes SET status = 'revoked'")) {
          const row = db.activation_codes.find((c) => c.id === bound[0] && c.status === 'unused');
          if (!row) return { success: true, meta: { changes: 0 } };
          row.status = 'revoked';
          return { success: true, meta: { changes: 1 } };
        }
        if (q.startsWith('INSERT INTO testers')) {
          db.testers.push({
            id: bound[0],
            status: 'active',
            activated_at: bound[1],
            expires_at: bound[2],
            created_at: bound[3],
            revoked_at: null,
          });
          return { success: true, meta: { changes: 1 } };
        }
        if (q.startsWith('INSERT INTO sessions')) {
          db.sessions.push({
            id: bound[0],
            tester_id: bound[1],
            installation_id_hash: bound[2],
            access_token_hash: bound[3],
            refresh_token_hash: bound[4],
            access_expires_at: bound[5],
            refresh_expires_at: bound[6],
            created_at: bound[7],
            last_validated_at: bound[8],
            revoked_at: null,
          });
          return { success: true, meta: { changes: 1 } };
        }
        if (q.startsWith('UPDATE sessions SET last_validated_at = ?')) {
          const s = db.sessions.find((x) => x.id === bound[1]);
          if (s) s.last_validated_at = bound[0];
          return { success: true, meta: { changes: s ? 1 : 0 } };
        }
        if (q.startsWith('UPDATE sessions SET access_token_hash = ?, refresh_token_hash = ?')) {
          const s = db.sessions.find(
            (x) => x.id === bound[4] && x.refresh_token_hash === bound[5] && x.revoked_at === null,
          );
          if (!s) return { success: true, meta: { changes: 0 } };
          s.access_token_hash = bound[0];
          s.refresh_token_hash = bound[1];
          s.access_expires_at = bound[2];
          s.last_validated_at = bound[3];
          return { success: true, meta: { changes: 1 } };
        }
        if (q.startsWith('UPDATE sessions SET revoked_at = ? WHERE refresh_token_hash = ?')) {
          const s = db.sessions.find((x) => x.refresh_token_hash === bound[1] && x.revoked_at === null);
          if (!s) return { success: true, meta: { changes: 0 } };
          s.revoked_at = bound[0];
          return { success: true, meta: { changes: 1 } };
        }
        if (q.startsWith("UPDATE testers SET status = 'revoked'")) {
          const t = db.testers.find((x) => x.id === bound[1] && x.status === 'active');
          if (!t) return { success: true, meta: { changes: 0 } };
          t.status = 'revoked';
          t.revoked_at = bound[0];
          return { success: true, meta: { changes: 1 } };
        }
        if (q.startsWith('UPDATE sessions SET revoked_at = ? WHERE tester_id = ?')) {
          let changes = 0;
          for (const s of db.sessions) {
            if (s.tester_id === bound[1] && s.revoked_at === null) {
              s.revoked_at = bound[0];
              changes += 1;
            }
          }
          return { success: true, meta: { changes } };
        }

        return { success: true, meta: { changes: 0 } };
      },
    };
    return stmt;
  }
}

const INSTALL_UUID = '11111111-1111-4111-8111-111111111111';

describe('Beta Authorization Worker (Mocked D1)', () => {
  it('activates a valid code, validates token, rotates refresh token, and rejects reuse', async () => {
    const db = new MockD1Database();
    const svc = new BetaAuthService(db);
    const now = 1_700_000_000_000;
    const code = 'BETA-1111-2222-3333-4444';
    await svc.adminCreateCode(await sha256Hex(code), now);

    // Valid activation
    const act = await svc.activate({ activationCode: code, installationId: INSTALL_UUID }, now);
    expect(act.accessToken).toBeTruthy();
    expect(act.refreshToken).toBeTruthy();
    expect(act.expiresAt).toBe(now + 30 * 24 * 60 * 60 * 1000);

    // Reused activation code rejected
    await expect(svc.activate({ activationCode: code, installationId: INSTALL_UUID }, now + 100)).rejects.toThrow(
      /Invalid or unavailable/,
    );

    // Valid token validation
    const val = await svc.validate({ accessToken: act.accessToken }, now + 1000);
    expect(val.authorized).toBe(true);

    // Expired access token validation (after 15m)
    await expect(svc.validate({ accessToken: act.accessToken }, now + 16 * 60 * 1000)).rejects.toThrow(/expired/i);

    // Refresh token rotation
    const refreshed = await svc.refresh({ refreshToken: act.refreshToken }, now + 16 * 60 * 1000);
    expect(refreshed.accessToken).not.toBe(act.accessToken);
    expect(refreshed.refreshToken).not.toBe(act.refreshToken);

    // Old rotated refresh token reuse rejected
    await expect(svc.refresh({ refreshToken: act.refreshToken }, now + 17 * 60 * 1000)).rejects.toThrow();

    // Expired beta (after 30 days)
    await expect(
      svc.refresh({ refreshToken: refreshed.refreshToken }, now + 31 * 24 * 60 * 60 * 1000),
    ).rejects.toThrow(/expired/i);
  });

  it('rejects invalid code, invalid installation, and enforces max 20 active testers', async () => {
    const db = new MockD1Database();
    const svc = new BetaAuthService(db, {
      maxActiveTesters: 2,
      accessTtlMs: 900_000,
      betaDurationMs: 30 * 86_400_000,
    });
    const now = 1_700_000_000_000;

    await expect(svc.activate({ activationCode: 'BETA-BAD-0000', installationId: INSTALL_UUID }, now)).rejects.toThrow();
    await expect(svc.activate({ activationCode: 'BETA-BAD-0000', installationId: 'not-a-uuid' }, now)).rejects.toThrow(
      /installation/i,
    );

    await svc.adminCreateCode(await sha256Hex('BETA-CODE-0001'), now);
    await svc.adminCreateCode(await sha256Hex('BETA-CODE-0002'), now);

    await svc.activate({ activationCode: 'BETA-CODE-0001', installationId: INSTALL_UUID }, now);
    await svc.activate(
      { activationCode: 'BETA-CODE-0002', installationId: '22222222-2222-4222-8222-222222222222' },
      now,
    );

    // Creating a 3rd code hits max tester limit (2 in this test config)
    await expect(svc.adminCreateCode(await sha256Hex('BETA-CODE-0003'), now)).rejects.toThrow(/limit/i);
  });

  it('prevents two concurrent activations from consuming the same code', async () => {
    const db = new MockD1Database();
    const svc = new BetaAuthService(db);
    const now = 1_700_000_000_000;
    const code = 'BETA-RACE-0001-0002';
    await svc.adminCreateCode(await sha256Hex(code), now);

    const results = await Promise.allSettled([
      svc.activate({ activationCode: code, installationId: INSTALL_UUID }, now),
      svc.activate(
        { activationCode: code, installationId: '22222222-2222-4222-8222-222222222222' },
        now,
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });

  it('handles tester revocation, session deactivation, and admin authentication', async () => {
    const db = new MockD1Database();
    const env: WorkerEnv = { DB: db, ADMIN_SECRET: 'super-secret-admin-key' };

    // Unauthenticated admin request rejected
    const unauth = await handleWorkerRequest(
      new Request('https://worker.example/api/admin/v1/testers', { method: 'GET' }),
      env,
    );
    expect(unauth.status).toBe(401);

    // Authenticated admin creates code
    const code = 'BETA-ADMIN-1234-5678';
    const codeHash = await sha256Hex(code);
    const createRes = await handleWorkerRequest(
      new Request('https://worker.example/api/admin/v1/codes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer super-secret-admin-key',
        },
        body: JSON.stringify({ codeHash }),
      }),
      env,
    );
    expect(createRes.status).toBe(201);

    // Activate via HTTP
    const actRes = await handleWorkerRequest(
      new Request('https://worker.example/api/v1/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activationCode: code, installationId: INSTALL_UUID }),
      }),
      env,
    );
    const actJson = (await actRes.json()) as { accessToken: string; refreshToken: string; testerId: string };
    expect(actRes.status).toBe(200);

    // Revoke tester via admin endpoint
    const revRes = await handleWorkerRequest(
      new Request(`https://worker.example/api/admin/v1/testers/${actJson.testerId}/revoke`, {
        method: 'POST',
        headers: { Authorization: 'Bearer super-secret-admin-key' },
      }),
      env,
    );
    expect(revRes.status).toBe(200);

    // Validate now fails because tester & sessions are revoked
    const valRes = await handleWorkerRequest(
      new Request('https://worker.example/api/v1/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: actJson.accessToken }),
      }),
      env,
    );
    expect(valRes.status).toBe(401);

    // Deactivate endpoint revokes session cleanly
    const deactRes = await handleWorkerRequest(
      new Request('https://worker.example/api/v1/deactivate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: actJson.refreshToken }),
      }),
      env,
    );
    expect(deactRes.status).toBe(200);
  });
});
