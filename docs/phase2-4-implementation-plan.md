# Phase 2–4 Implementation Plan — Reliability, User Experience & Intelligence

## 1. Current Architecture Assessment

The Phase 1 + Phase 1.5 codebase is organized cleanly into:
- `src/manifest/manifest.ts`: MV3 manifest with minimal permissions (`storage`, `tabs`, `declarativeNetRequest`) and hosts (`x.com`, `twitter.com`, `t.co`).
- `src/modules/`: Pure, testable domain modules (`storage`, `groups`, `queue`, `repost`, `data-saver`, `entitlements`).
- `src/background/`: Service worker (`index.ts`), `QueueManager`, and `ExecutionManager`.
- `src/content/`: DOM readers and repost controllers (`selectors.ts`, `group-reader.ts`, `post-extractor.ts`, `repost-controller.ts`, `media-controller.ts`).
- `src/popup/`: Lightweight React + Tailwind + Zustand popup UI.

### Existing Functionality Reused
- `StorageAdapter` (`ChromeLocalStorageAdapter` with per-key read-modify-write locks + `InMemoryStorageAdapter` for tests).
- `parsePostUrl`, `parseTcoHtmlRedirect`, `extractLinksFromMessage`, `selectMessagesInBoundary`, `mergeChronologicalMessages`.
- `QueueItem` state machine and `DataSaverManager` (`declarativeNetRequest` session rules).
- `ExecutionManager.recoverOnStartup()` and `QueueManager.resetInterruptedItems()`.

### Current Architectural Limitations
1. **No Retry/Backoff Policy:** Failed items are marked `FAILED` immediately without exponential backoff, jitter, or `nextRetryAt` scheduling.
2. **Basic Checkpoint:** `agr:executionState` lacks a formal `sessionId`, processing `stage`, or completed group tracking (`completionSentGroupIds`), and doesn't track execution sessions for history.
3. **Scattered Deduplication:** Canonical post ID checks and shortlink dedup exist in `queue/index.ts` and `queue-manager.ts` but aren't unified in a dedicated deduplication service.
4. **No Structured Diagnostics:** Errors are only written as a single string on `QueueItem.error`; there is no bounded structured log with JSON/CSV export.
5. **Cramped 420px Popup:** Insufficient space for searchable execution history, per-group settings, diagnostics, and rule configuration without overwhelming the user.
6. **Static Pacing & No Filtering Rules:** Fixed delay levels only; no post classification, inclusion/exclusion rules, or adaptive rate-limit pacing.

---

## 2. Schema & Storage Changes (Schema v1 -> v2)

All data remains local in `chrome.storage.local` via `StorageAdapter`:

| Key | Type / Change | Purpose |
|---|---|---|
| `agr:schemaVersion` | `number` (`2`) | Tracks storage migration version |
| `agr:queue` | `Record<string, QueueItem>` | Extended with `retry` (`attemptCount`, `lastAttemptAt`, `nextRetryAt`, `lastError`, `errorCategory`), `classification`, `ruleEvaluation` |
| `agr:executionState` | `ExecutionState` | Extended with `sessionId`, `stage`, `completedGroupIds`, `completionSentGroupIds` |
| `agr:sessions` | `ExecutionSession[]` | Bounded session-level execution history (search/filter without touching `agr:processedPostIds`) |
| `agr:logs` | `DiagnosticLogEntry[]` | Bounded structured logs (`DEBUG`, `INFO`, `WARN`, `ERROR`) |
| `agr:groupConfigs` | `Record<string, GroupConfig>` | Per-group overrides (enabled, maxPostsPerRun, completion override, rules) |
| `agr:pacingState` | `PacingState` | Adaptive rate-limit pacing state (`currentDelayMs`, `consecutiveSuccesses`, `consecutiveRateLimits`, `cooldownUntil`) |
| `agr:settings` | `UserSettings` | Extended with retry, pacing, retention, log level, and global rule defaults |

### Migration Strategy
- `runStorageMigrations(store)` in `src/modules/storage/migrations.ts` is **idempotent**.
- Reads `agr:schemaVersion` (default `1` if missing).
- Migrates `v1 -> v2`: backfills new `UserSettings` defaults without overwriting existing user preferences, normalizes existing `QueueItem` entries to include `retry` metadata while preserving `status`, `processedAt`, and `sourceGroupIds`, and preserves `agr:processedPostIds` and `agr:history` intact.

---

## 3. Module-Level Implementation Plan

### Phase 2 — Reliability
1. `src/modules/retry/index.ts`: `RetryManager` with exponential backoff, jitter, max attempts, `categorizeError()` (`RATE_LIMIT`, `TRANSIENT_NETWORK`, `DOM_UNCERTAIN`, `AUTH_REQUIRED`, `PERMANENT_UNAVAILABLE`, `UNKNOWN`), and `computeNextRetry()`.
2. `src/modules/dedup/index.ts`: `DuplicateDetector` centralizing canonical URL normalization, `tweetId` matching, shortlink dedup, `processedPostIds` lookup, and multi-group `sourceGroupIds` merging.
3. `src/modules/diagnostics/index.ts`: `DiagnosticsLogger` supporting `DEBUG`/`INFO`/`WARN`/`ERROR`, session/item/group/category tagging, safe metadata sanitization (no tokens/cookies/DM text), bounded retention, filtering, and JSON/CSV export.
4. `src/modules/storage/migrations.ts`: Idempotent `v1 -> v2` migration.
5. `src/background/execution-manager.ts` & `queue-manager.ts`: Integrate `RetryManager`, `DuplicateDetector`, `DiagnosticsLogger`, and session checkpoints (`sessionId`, `stage`, `completionSentGroupIds`).

### Phase 3 — User Experience (User-Centric, Comfortable & Clear)
1. `src/modules/history/index.ts`: Session & item history query/filter/search helpers; clearing history does **not** clear `agr:processedPostIds` unless explicitly requested.
2. `src/modules/groups/config.ts`: Per-group configuration inheritance & validation (`resolveGroupSettings(global, groupConfig)`).
3. `src/modules/settings/index.ts`: Settings validation with safe numeric bounds and plain-English descriptions.
4. `src/dashboard/` (`index.html`, `DashboardApp.tsx`, clean modular pages): Full-page responsive dashboard (Overview, Groups & Per-Group Config, Queue & Needs Attention, Searchable History, Diagnostics & Logs, Advanced Settings) opened cleanly from a prominent **"Open Dashboard"** button in the lightweight Popup.

### Phase 4 — Intelligence
1. `src/modules/intelligence/classifier.ts`: Deterministic post classifier (`original`, `repost`, `reply`, `promotional`, `media_heavy`, `external_link`, `unsupported`, `unknown`) with human-readable reasons.
2. `src/modules/intelligence/rules.ts`: Safe inclusion/exclusion rule evaluator with ReDoS/length guards, deterministic order, and match explanation; invalid rules fail open (never drop posts).
3. `src/modules/intelligence/pacing.ts`: `AdaptivePacer` adjusting delays on rate-limit/transient errors and gradually recovering on success within hard `[minMs, maxMs]` bounds.
4. `src/modules/intelligence/recovery.ts`: `decideRecoveryAction()` returning `CONFIRMED_COMPLETED`, `SAFE_TO_RETRY`, `NEEDS_ATTENTION`, `PERMANENTLY_FAILED`, or `STATE_UNCERTAIN` (defaulting uncertain states to `NEEDS_ATTENTION`).

---

## 4. Testing Strategy & Risks
- **Unit & Integration Tests:** Vitest suites for each phase (`phase2-reliability.test.ts`, `phase3-ux.test.ts`, `phase4-intelligence.test.ts`) using `InMemoryStorageAdapter` and deterministic fixtures.
- **Browser Testing:** Automated browser tests remain skipped per workspace rule (`Skip Automated Browser Testing`); all Chrome/X UI & DNR live tests will be clearly marked `NOT TESTED` with manual verification steps.
- **Key Risks:** Service worker termination mid-run (mitigated by idempotent checkpoints + `interruptedRecovery` + `decideRecoveryAction`), invalid user regexes (mitigated by pattern length/safety validation and fail-open behavior).
