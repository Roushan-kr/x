import { describe, expect, it, vi } from 'vitest';
import { BetaAuthManager } from '../../src/modules/beta-auth';
import { InMemoryStorageAdapter } from '../../src/modules/storage';

describe('Extension BetaAuthManager', () => {
  it('fails closed when unactivated and activates via Worker API', async () => {
    const mem = new InMemoryStorageAdapter();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          accessToken: 'acc-1',
          refreshToken: 'ref-1',
          accessExpiresAt: Date.now() + 900_000,
          expiresAt: Date.now() + 30 * 86_400_000,
        }),
        { status: 200 },
      ),
    );

    const auth = new BetaAuthManager(mem, fetchMock);
    const before = await auth.ensureAuthorized();
    expect(before.authorized).toBe(false);
    expect(before.reason).toBe('NOT_ACTIVATED');

    const activated = await auth.activate('BETA-TEST-1111-2222');
    expect(activated.status).toBe('active');
    expect(activated.installationId).toBeTruthy();
  });

  it('auto-refreshes expired access token and persists rotated tokens', async () => {
    const mem = new InMemoryStorageAdapter();
    const now = 1_700_000_000_000;
    await mem.set('agr:betaAuth', {
      installationId: '11111111-1111-4111-8111-111111111111',
      status: 'active',
      accessToken: 'old-acc',
      refreshToken: 'old-ref',
      accessExpiresAt: now - 1000,
      expiresAt: now + 86_400_000,
      lastValidatedAt: now - 10_000,
      lastError: null,
      apiBaseUrl: 'https://agr-beta-auth.workers.dev',
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          accessToken: 'new-acc',
          refreshToken: 'new-ref',
          accessExpiresAt: now + 900_000,
          expiresAt: now + 86_400_000,
        }),
        { status: 200 },
      ),
    );

    const auth = new BetaAuthManager(mem, fetchMock);
    const check = await auth.ensureAuthorized(now);
    expect(check.authorized).toBe(true);

    const state = await auth.getState();
    expect(state.accessToken).toBe('new-acc');
    expect(state.refreshToken).toBe('new-ref');
  });

  it('fails closed on offline condition and clears tokens on revocation', async () => {
    const mem = new InMemoryStorageAdapter();
    const now = 1_700_000_000_000;
    await mem.set('agr:betaAuth', {
      installationId: '11111111-1111-4111-8111-111111111111',
      status: 'active',
      accessToken: 'acc-1',
      refreshToken: 'ref-1',
      accessExpiresAt: now + 600_000,
      expiresAt: now + 86_400_000,
      lastValidatedAt: now - 10_000,
      lastError: null,
      apiBaseUrl: 'https://agr-beta-auth.workers.dev',
    });

    const offlineAuth = new BetaAuthManager(mem, vi.fn().mockRejectedValue(new Error('Network down')));
    const offlineRes = await offlineAuth.ensureAuthorized(now);
    expect(offlineRes.authorized).toBe(false);
    expect(offlineRes.reason).toBe('OFFLINE');

    const revokedAuth = new BetaAuthManager(
      mem,
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: false, code: 'TESTER_REVOKED', error: 'Revoked' }), {
          status: 403,
        }),
      ),
    );
    const revokedRes = await revokedAuth.ensureAuthorized(now);
    expect(revokedRes.authorized).toBe(false);
    expect(revokedRes.reason).toBe('REVOKED');
    expect((await revokedAuth.getState()).accessToken).toBeNull();
  });
});
