# Phase 1.5 — Functional Validation, Reliability & Security Audit Report

**Project:** Automatic Group RT (Improved)  
**Date:** 2026-12-13  
**Scope:** Phase 1 parity, reliability, privacy/storage audit, Data Saver rule lifecycle, and regression fixes.

---

## 1. Executive Summary

Following the initial Phase 1 implementation and a second-pass risk review, all confirmed defects have been resolved:

1. **Group vs. 1-on-1 DM Filtering (`src/content/group-reader.ts`):** `isGroupConversationRow()` now requires `memberCount >= 3`, an explicit `"group chat"` aria label, or a `g<digits>` ID, and explicitly rejects `^\d+-\d+$` 1-on-1 DM IDs unless marked as a group chat. Ambiguous rows are rejected.
2. **Message Privacy & Storage (`src/content/post-extractor.ts`, `src/modules/queue/index.ts`, `src/background/queue-manager.ts`, `src/popup/pages/QueuePage.tsx`):** Removed persisted 140-character DM text snippets (`dmText`) from `agr:queue` in `chrome.storage.local`. Queue items now store only `sourceMessageKey` (message ID) and `sharedAt` (timestamp) alongside the normalized post URL. `chrome.storage.session` is not used.
3. **Upward-Scroll Message Ordering (`src/content/group-reader.ts`, `src/modules/repost/link-parser.ts`):** Added `mergeChronologicalMessages()` to preserve oldest-to-newest chronological order when scrolling upward.
4. **Focal Post Safety Fallback (`src/content/repost-controller.ts`):** Removed the `articles[0]` fallback in `findFocalPostArticle()` so it returns `null` if no article matches `tweetId`.
5. **Duplicate Completion Messages on Resume (`src/background/execution-manager.ts`):** Scoped `trySendCompletionMessages()` to `processedGroupsInRun`.
6. **Crash Recovery Undo Protection (`src/background/queue-manager.ts`, `src/background/execution-manager.ts`):** Interrupted `PROCESSING` items are reset with `interruptedRecovery: true` and inspected with `redoReposted: false` so already-reposted items are not undone.
7. **Minimal Manifest Permissions (`src/manifest/manifest.ts`):** Removed unused `scripting` and `alarms` permissions and redundant wildcard subdomains, leaving `['storage', 'tabs', 'declarativeNetRequest']` and `['https://x.com/*', 'https://twitter.com/*', 'https://t.co/*']`.

---

## 2. Evidence Classification by Verification Layer

1. **Automated Unit-Test Verification (`PASS (Unit)`):**
   - `pnpm test` — 5 test files, 18 tests passed.
2. **Mocked Integration-Test Verification (`PASS (Mocked Integration)`):**
   - `DataSaverManager` enable/disable/error-cleanup lifecycle tested against mocked `chrome.declarativeNetRequest.updateSessionRules`.
   - `QueueManager` enqueueing, privacy (no `dmText`), and crash recovery tested against `InMemoryStorageAdapter`.
3. **Code & Manifest Audit (`PASS (Code Audit)`):**
   - Static inspection of `src/` and `dist/manifest.json` for permissions, storage keys, DNR rule IDs, and error-handling paths.
4. **Real Chrome Browser Verification (`NOT TESTED`):**
   - Skipped due to workspace rule (`Skip Automated Browser Testing`).
5. **Real X Account Interaction Verification (`NOT TESTED`):**
   - Skipped due to workspace rule (`Skip Automated Browser Testing`) and lack of an active authenticated X test session.

---

## 3. Detailed Validation Matrix

| Test Scenario | Expected Behaviour | Actual Behaviour | Result | Evidence | Fix | Remaining Limitations |
|---|---|---|---|---|---|---|
| Production build & TypeScript check | `tsc --noEmit` and `vite build` succeed with 0 errors | Compiled and bundled to `dist/` | **PASS (Unit)** | `pnpm build` exit code 0 | Removed unused permissions in `manifest.ts` | None for build |
| Group vs. 1-on-1 DM detection | Rejects 2-participant 1-on-1 DMs & ambiguous rows; accepts groups (`>=3` members, `"group chat"` aria, or `g<digits>` ID) | All 5 fixture cases passed | **PASS (Unit)** | `regression-audit.test.ts` | Tightened `isGroupConversationRow()` | Live X Chat DOM not tested (**NOT TESTED** in Chrome) |
| Message privacy & storage | No raw DM text persisted in `chrome.storage.local` or `chrome.storage.session` | `agr:queue` stores `sourceMessageKey` + `sharedAt`; `'dmText' in item === false` | **PASS (Mocked Integration)** | `regression-audit.test.ts` + `src/` grep | Removed `dmText` / 140-char snippet | None |
| Upward-scroll message order | Oldest-to-newest order preserved when scrolling up | Preserved chronological order without timestamps | **PASS (Unit)** | `regression-audit.test.ts` | Added `mergeChronologicalMessages()` | Live virtualized X Chat scroll **NOT TESTED** |
| URL normalization & deduplication | `x.com`, `twitter.com`, mirrors normalized; duplicates merged | Normalized & merged across groups | **PASS (Unit)** | `link-parser.test.ts`, `queue.test.ts` | None | Live `t.co` network fetch **NOT TESTED** |
| Boundary & cutoff detection | Stops at own non-link message or fallback window | Stops accurately; ignores own messages containing status links | **PASS (Unit)** | `link-parser.test.ts`, `regression-audit.test.ts` | None | Per-group `lastProcessedAt` not persisted; relies on `processedPostIds` + own-message boundary |
| Focal post identification | Never clicks repost on an unrelated `<article>` | Returns `null` when `tweetId` permalink is absent | **PASS (Code Audit)** | Inspection of `repost-controller.ts` | Removed `articles[0]` fallback | Live X post DOM **NOT TESTED** |
| Interrupted `PROCESSING` recovery | Resets `PROCESSING` -> `PENDING` with `interruptedRecovery: true` and `redoReposted: false` | Verified with `InMemoryStorageAdapter` | **PASS (Mocked Integration)** | `regression-audit.test.ts` | Added `interruptedRecovery` flag | Live Chrome SW restart **NOT TESTED** |
| Data Saver DNR rule lifecycle | Unique rule IDs, idempotent `enable()`, scoped `disable()`, cleanup on error, X API XHRs unblocked | Verified rule structure, repeated `enable()`, and `finally` cleanup | **PASS (Mocked Integration)** | `data-saver.test.ts` | None | Real Chrome DevTools Network blocking & byte savings **NOT TESTED** |
| Real Chrome & X E2E workflow | Scan, collect, repost, Data Saver network block, Stop/Resume in Chrome | Not executed | **NOT TESTED** | Skipped per `Skip Automated Browser Testing` rule | N/A | Requires controlled manual Chrome testing |

---

## 4. Data Saver Rule Lifecycle Audit

- **Unique Rule IDs:** `DATA_SAVER_RULE_IDS = [9201, 9202, 9203]`; active rules use `9201` (media CDNs) and `9202` (`image`/`media` resource types on X).
- **Idempotency:** `DataSaverManager.enable(tabId)` passes `removeRuleIds: [...DATA_SAVER_RULE_IDS]` with `addRules`, preventing duplicate rules on repeated calls.
- **Scoped Cleanup:** `DataSaverManager.disable()` passes `removeRuleIds: [...DATA_SAVER_RULE_IDS], addRules: []`, removing only this extension's Data Saver rules.
- **Error & Startup Cleanup:** `ExecutionManager.runLoop()` and `ExecutionManager.manualRepost()` both call `dataSaverManager.disable()` inside `finally`. `ExecutionManager.recoverOnStartup()` calls `dataSaverManager.disable()` and resets any stale `isRunning: true` state to `stopped`.
- **Tab Scoping & Essential X APIs:** Rules are scoped via `condition.tabIds: [tabId]` and do not block `x.com/i/api/*` or `api.x.com/*` `xmlhttprequest` requests.

---

## 5. Reproducible Manual Verification Steps (Chrome)

1. Run `pnpm build` and load `dist/` via `chrome://extensions` → **Load unpacked**.
2. Open `https://x.com/i/chat` on a controlled test account.
3. Open the extension popup → **Groups** → **Scan**, verify only group chats appear (no 1-on-1 DMs).
4. Select a test group with 1–2 test posts, open Chrome DevTools (**Network** tab), ensure **Data Saver** is enabled in **Settings**, and click **Start**.
5. Verify in DevTools Network that requests to `pbs.twimg.com` / `video.twimg.com` and `image`/`media` types are blocked while X Chat/post GraphQL requests succeed.
6. Click **Stop** mid-run, reload an X post tab, and confirm images/videos load normally again.
7. Click **Resume** and confirm completed posts are not repeated.
