#!/usr/bin/env node
import crypto from 'node:crypto';

const BASE_URL = (process.env.BETA_API_URL || '').replace(/\/+$/, '');
const ADMIN_SECRET = process.env.BETA_ADMIN_SECRET || '';

function generateReadableCode() {
  // 16 random bytes (128 bits entropy) formatted as 4-char groups
  const raw = crypto.randomBytes(16).toString('hex').toUpperCase();
  return `BETA-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

async function apiRequest(method, path, body) {
  if (!BASE_URL) {
    throw new Error('Set BETA_API_URL (e.g. https://agr-beta-auth.<subdomain>.workers.dev).');
  }
  if (!ADMIN_SECRET) {
    throw new Error('Set BETA_ADMIN_SECRET from your secure local environment.');
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ADMIN_SECRET}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Request failed with HTTP ${res.status}`);
  }
  return data;
}

async function main() {
  const [command, arg] = process.argv.slice(2);

  switch (command) {
    case 'create-code': {
      const code = generateReadableCode();
      const codeHash = sha256Hex(code);
      const res = await apiRequest('POST', '/api/admin/v1/codes', { codeHash });
      console.log('Activation code created (displayed ONCE — store securely, not saved on server):');
      console.log(`  Code ID: ${res.id}`);
      console.log(`  Code:    ${code}`);
      break;
    }

    case 'list-testers': {
      const res = await apiRequest('GET', '/api/admin/v1/testers');
      console.table(
        (res.testers || []).map((t) => ({
          id: t.id,
          status: t.status,
          activated: new Date(t.activated_at).toISOString(),
          expires: new Date(t.expires_at).toISOString(),
          activeSessions: t.active_sessions,
        })),
      );
      break;
    }

    case 'inspect-tester': {
      if (!arg) throw new Error('Usage: beta-admin.mjs inspect-tester <testerId>');
      const res = await apiRequest('GET', `/api/admin/v1/testers/${encodeURIComponent(arg)}`);
      console.log(JSON.stringify(res, null, 2));
      break;
    }

    case 'revoke-tester': {
      if (!arg) throw new Error('Usage: beta-admin.mjs revoke-tester <testerId>');
      await apiRequest('POST', `/api/admin/v1/testers/${encodeURIComponent(arg)}/revoke`);
      console.log(`Tester ${arg} revoked.`);
      break;
    }

    case 'revoke-code': {
      if (!arg) throw new Error('Usage: beta-admin.mjs revoke-code <codeId>');
      await apiRequest('POST', `/api/admin/v1/codes/${encodeURIComponent(arg)}/revoke`);
      console.log(`Activation code ${arg} revoked.`);
      break;
    }

    default:
      console.log('Commands: create-code | list-testers | inspect-tester <id> | revoke-tester <id> | revoke-code <id>');
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exitCode = 1;
});
