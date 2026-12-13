# Beta Tester Authorization System — Design Document

## 1. Repository Audit Summary

- **Existing Extension:** Manifest V3 Chrome Extension (`src/manifest/manifest.ts`) with:
  - `ExecutionManager` (`src/background/execution-manager.ts`) controlling `scanGroups()`, `startExecution('start' | 'resume')`, `stopExecution()`, and `manualRepost()`.
  - `StorageAdapter` (`src/modules/storage/index.ts`) using `chrome.storage.local`.
  - `src/modules/entitlements/index.ts` currently holding a local placeholder (`APP_CONFIG`).
  - Popup (`src/popup/App.tsx`) and Full-Page Dashboard (`src/dashboard/DashboardApp.tsx`).
- **Existing Cloudflare Infrastructure:** None found in the repository (`wrangler.jsonc` / D1 database will be created fresh under `worker/`).

---

## 2. Architecture Overview

```text
┌──────────────────────────────┐         HTTPS (JSON)         ┌──────────────────────────────┐
│  Chrome Extension (MV3)      │ ───────────────────────────► │  Cloudflare Worker (worker/) │
│  - Activation UI (Popup/Dash)│                              │  - /api/v1/activate          │
│  - Background BetaAuthClient │ ◄─────────────────────────── │  - /api/v1/validate          │
│  - ExecutionManager Gate     │                              │  - /api/v1/refresh           │
│  - chrome.storage.local      │                              │  - /api/v1/deactivate        │
└──────────────────────────────┘                              │  - /api/admin/v1/* (secret)  │
                                                              └──────────────┬───────────────┘
                                                                             │ D1 Binding (DB)
                                                                             ▼
┌──────────────────────────────┐         HTTPS + Admin Secret ┌──────────────────────────────┐
│  Local Admin CLI             │ ───────────────────────────► │  Cloudflare D1 (SQLite)      │
│  (worker/cli/beta-admin.mjs) │                              │  - testers                   │
└──────────────────────────────┘                              │  - activation_codes          │
                                                              │  - sessions                  │
                                                              │  - rate_limits               │
                                                              └──────────────────────────────┘
```

---

## 3. Core Design Decisions

1. **Opaque Cryptographic Tokens (No Custom JWT):**
   - Access token: 32 random bytes (base64url), 15-minute TTL.
   - Refresh token: 32 random bytes (base64url), bounded by `tester.expires_at` (max 30 days from activation).
   - Only SHA-256 hashes of tokens, activation codes, and `installationId` are stored in D1.
2. **Atomic Activation & 20-Tester Cap:**
   - `POST /api/v1/activate` checks active tester count (`status = 'active' AND expires_at > now`) < 20, atomically consumes the unused code (`UPDATE activation_codes SET status = 'consumed', consumed_at = ?, tester_id = ? WHERE id = ? AND status = 'unused'`), and checks `changes === 1` before creating the tester & session. If `changes === 0` (concurrent race), it aborts cleanly.
3. **Refresh Token Rotation:**
   - `POST /api/v1/refresh` atomically rotates `refresh_token_hash` only if the current `refresh_token_hash` matches and `revoked_at IS NULL` and `tester.status = 'active'` and `tester.expires_at > now`. Any reuse of an old refresh token fails immediately.
4. **One Active Installation Policy:**
   - Each activation binds to a locally generated random UUID (`installationId`, hashed in `sessions.installation_id_hash`).
   - Reactivation requires admin revocation or a new code.
5. **Extension Enforcement:**
   - Tokens and installation UUID are stored in `chrome.storage.local` (never `chrome.storage.sync`).
   - `ExecutionManager.startExecution('start' | 'resume')` calls `betaAuthManager.ensureAuthorized()` before starting or resuming.
   - During an active queue run, `ExecutionManager` validates/refreshes at queue item boundaries; if authorization is revoked/expired and cannot be renewed, it stops safely at the queue boundary without corrupting an in-flight repost.
   - Offline behavior: if offline and a valid cached `accessExpiresAt` > `now` exists (or within a short network-error check), wait — fail closed before *new* executions when authorization cannot be confirmed!
6. **Admin Separation:**
   - Admin endpoints (`/api/admin/v1/*`) require `Authorization: Bearer <ADMIN_SECRET>` compared in constant time via `crypto.subtle.timingSafeEqual`.
   - The extension bundle never contains `ADMIN_SECRET` or any signing secret.
