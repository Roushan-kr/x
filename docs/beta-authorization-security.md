# Beta Authorization — Security & Privacy Architecture

## 1. Security Controls Implemented

- **Opaque Cryptographic Tokens:** Access tokens (15-minute TTL) and refresh tokens (bounded by 30-day activation expiry) are 256-bit random values generated with `crypto.getRandomValues()`.
- **Hashed Storage Only:** Activation codes, access tokens, refresh tokens, and `installationId` values are SHA-256 hashed before storage in D1. Plaintext codes are shown once in the local Admin CLI and never stored or logged on the server.
- **Atomic Code Consumption & Token Rotation:**
  - `POST /api/v1/activate` uses `UPDATE activation_codes SET status = 'consumed' ... WHERE id = ? AND status = 'unused'` and verifies `changes === 1` so concurrent requests cannot consume the same code.
  - `POST /api/v1/refresh` uses `UPDATE sessions ... WHERE id = ? AND refresh_token_hash = ? AND revoked_at IS NULL` and verifies `changes === 1`, rejecting reuse of rotated refresh tokens.
- **Constant-Time Admin Auth:** `/api/admin/v1/*` verifies `Authorization: Bearer <ADMIN_SECRET>` using `timingSafeEqualStrings()` over SHA-256 digests.
- **Rate Limiting:** `/api/v1/activate` enforces a 10-attempt per 15-minute window in D1 `rate_limits`.
- **Generic Public Errors:** Activation errors avoid leaking whether a code exists vs. was already consumed.
- **Local-Only Extension Storage:** Extension tokens and installation UUID are stored in `chrome.storage.local` (never `chrome.storage.sync`).
- **Background Enforcement:** `ExecutionManager` enforces `betaAuthManager.ensureAuthorized()` before `scanGroups()`, `startExecution('start' | 'resume')`, `manualRepost()`, and at queue boundaries during runs.

---

## 2. Known Security Limitations

1. **Client-Side Extension Tampering:** A user with local access to an unpacked Chrome extension can inspect or modify local JavaScript files on their own machine. Local `installationId` values and client-side UI gates are not tamper-proof against a determined local modifier; server-side validation only protects Worker endpoints and enforces the 20-tester / 30-day cap for unmodified clients.
2. **No Browser Fingerprinting:** Per privacy policy, `installationId` is a random local UUID, not a hardware/browser fingerprint.
3. **Mocked vs. Live Worker Testing:** Automated unit tests in `tests/unit/beta-auth-worker.test.ts` use an in-memory D1 mock; live D1 SQLite execution should be verified with `wrangler dev --local` / `wrangler d1 migrations apply` after provisioning the D1 database.
