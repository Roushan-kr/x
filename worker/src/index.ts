import { timingSafeEqualStrings } from './crypto';
import { BetaApiError, BetaAuthService, type D1DatabaseLike } from './db';

export interface WorkerEnv {
  DB: D1DatabaseLike;
  ADMIN_SECRET?: string;
  MAX_ACTIVE_TESTERS?: string;
  ACCESS_TTL_SEC?: string;
  BETA_DURATION_DAYS?: string;
  ALLOWED_ORIGIN?: string;
}

function jsonResponse(data: unknown, status = 200, origin = '*'): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  });
}

async function readJsonBody<T>(request: Request): Promise<T> {
  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength > 16_384) {
    throw new BetaApiError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large.');
  }
  try {
    return (await request.json()) as T;
  } catch {
    throw new BetaApiError(400, 'INVALID_JSON', 'Expected valid JSON body.');
  }
}

async function requireAdmin(request: Request, env: WorkerEnv): Promise<void> {
  if (!env.ADMIN_SECRET) {
    throw new BetaApiError(503, 'ADMIN_NOT_CONFIGURED', 'Admin secret is not configured.');
  }
  const authHeader = request.headers.get('authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || !(await timingSafeEqualStrings(token, env.ADMIN_SECRET))) {
    throw new BetaApiError(401, 'ADMIN_UNAUTHORIZED', 'Unauthorized.');
  }
}

export async function handleWorkerRequest(request: Request, env: WorkerEnv): Promise<Response> {
  const origin = env.ALLOWED_ORIGIN || '*';

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      },
    });
  }

  const url = new URL(request.url);
  if (url.protocol !== 'https:' && url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
    return jsonResponse({ ok: false, code: 'HTTPS_REQUIRED', error: 'HTTPS is required.' }, 400, origin);
  }

  const service = new BetaAuthService(env.DB, {
    maxActiveTesters: Math.max(1, Number(env.MAX_ACTIVE_TESTERS ?? '20') || 20),
    accessTtlMs: Math.max(60, Number(env.ACCESS_TTL_SEC ?? '900') || 900) * 1000,
    betaDurationMs: Math.max(1, Number(env.BETA_DURATION_DAYS ?? '30') || 30) * 24 * 60 * 60 * 1000,
  });

  try {
    if (request.method === 'POST' && url.pathname === '/api/v1/activate') {
      const body = await readJsonBody<{ activationCode?: string; installationId?: string }>(request);
      const clientIp = request.headers.get('cf-connecting-ip') ?? 'unknown';
      const data = await service.activate({
        activationCode: String(body.activationCode ?? ''),
        installationId: String(body.installationId ?? ''),
        rateKey: clientIp,
      });
      return jsonResponse({ ok: true, ...data }, 200, origin);
    }

    if (request.method === 'POST' && url.pathname === '/api/v1/validate') {
      const body = await readJsonBody<{ accessToken?: string }>(request);
      const data = await service.validate({ accessToken: String(body.accessToken ?? '') });
      return jsonResponse({ ok: true, ...data }, 200, origin);
    }

    if (request.method === 'POST' && url.pathname === '/api/v1/refresh') {
      const body = await readJsonBody<{ refreshToken?: string }>(request);
      const data = await service.refresh({ refreshToken: String(body.refreshToken ?? '') });
      return jsonResponse({ ok: true, ...data }, 200, origin);
    }

    if (request.method === 'POST' && url.pathname === '/api/v1/deactivate') {
      const body = await readJsonBody<{ refreshToken?: string }>(request);
      const data = await service.deactivate({ refreshToken: String(body.refreshToken ?? '') });
      return jsonResponse({ ok: true, ...data }, 200, origin);
    }

    // Admin routes
    if (url.pathname.startsWith('/api/admin/v1/')) {
      await requireAdmin(request, env);

      if (request.method === 'POST' && url.pathname === '/api/admin/v1/codes') {
        const body = await readJsonBody<{ codeHash?: string }>(request);
        const data = await service.adminCreateCode(String(body.codeHash ?? ''));
        return jsonResponse({ ok: true, ...data }, 201, origin);
      }

      if (request.method === 'GET' && url.pathname === '/api/admin/v1/testers') {
        const testers = await service.adminListTesters();
        return jsonResponse({ ok: true, testers }, 200, origin);
      }

      const inspectMatch = url.pathname.match(/^\/api\/admin\/v1\/testers\/([^/]+)$/);
      if (request.method === 'GET' && inspectMatch) {
        const data = await service.adminInspectTester(inspectMatch[1]);
        return jsonResponse({ ok: true, ...data }, 200, origin);
      }

      const revokeTesterMatch = url.pathname.match(/^\/api\/admin\/v1\/testers\/([^/]+)\/revoke$/);
      if (request.method === 'POST' && revokeTesterMatch) {
        const data = await service.adminRevokeTester(revokeTesterMatch[1]);
        return jsonResponse({ ok: true, ...data }, 200, origin);
      }

      const revokeCodeMatch = url.pathname.match(/^\/api\/admin\/v1\/codes\/([^/]+)\/revoke$/);
      if (request.method === 'POST' && revokeCodeMatch) {
        const data = await service.adminRevokeCode(revokeCodeMatch[1]);
        return jsonResponse({ ok: true, ...data }, 200, origin);
      }
    }

    return jsonResponse({ ok: false, code: 'NOT_FOUND', error: 'Endpoint not found.' }, 404, origin);
  } catch (err) {
    if (err instanceof BetaApiError) {
      return jsonResponse({ ok: false, code: err.code, error: err.message }, err.status, origin);
    }
    console.error(JSON.stringify({ event: 'worker_error', path: url.pathname }));
    return jsonResponse({ ok: false, code: 'INTERNAL_ERROR', error: 'Internal server error.' }, 500, origin);
  }
}

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleWorkerRequest(request, env);
  },
};
