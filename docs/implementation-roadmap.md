# Implementation Roadmap

## Phase 1 — Functional Parity & Verified Data Saver (Current Scope)
1. **Inspection & Documentation:** Inspect reference extension, document findings, architecture, and limitations.
2. **Project Setup:** Initialize TypeScript + Vite + CRXJS + React + Tailwind + Zustand + Vitest + Playwright with `pnpm`.
3. **Pure Core Modules & Unit Tests:**
   - Storage abstraction (`ChromeLocalStorageAdapter` + `InMemoryStorageAdapter`).
   - Post URL parser, normalizer, and message boundary cutoff logic.
   - Queue manager (`PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`, `NEEDS_ATTENTION`, `SKIPPED`).
   - Data Saver `declarativeNetRequest` rule builder & lifecycle manager.
   - Local `APP_CONFIG` entitlement placeholder.
4. **Background Service Worker & Content Scripts:**
   - Typed messaging protocol.
   - Group scanner & message reader on X Chat DOM.
   - Repost controller with state verification and graceful error handling.
   - Execution manager with Start, Stop, Resume, Manual Repost, and optional Completion Message.
5. **Popup / Side Panel UI:**
   - Groups tab (scan, search, select/deselect).
   - Queue tab (progress, Start/Stop/Resume, Manual Repost, status filters).
   - Needs Attention tab (inspect errors, retry, skip, open).
   - Settings tab (Data Saver toggle, delays, completion message template, local config key info).
6. **Verification:**
   - Unit tests (`vitest`) for parser, queue, storage, crash recovery, and Data Saver rules (17 tests passing).
   - Build verification (`pnpm build`) producing a loadable `dist/` unpacked extension.
   - Manual Chrome & DevTools Network verification (see `docs/phase1-validation-report.md`).

---

## Phase 2 — Reliability (Future)
- Exponential backoff and smarter retry policies.
- Cross-session browser crash recovery checkpoints.
- Richer execution diagnostics and exportable logs.

## Phase 3 — User Experience (Future)
- Full-page dashboard and analytics.
- Searchable execution history.
- Customizable per-group rules.

## Phase 4 — Intelligence (Future)
- Advanced post classification and filtering.
- Adaptive rate-limit pacing.

## Phase 5 — Optional Backend (Future)
- Optional account sync and remote configuration.
