# Feature Specification — Automatic Group RT (Improved)

This document defines the Phase 1 functional parity specification for the independent Chrome Extension.

---

## Feature 1: Group Selection
- **Scan Groups:** Scan the user's X Chat inbox (`https://x.com/i/chat`) to discover group conversations (`id`, `name`, `url`, `memberCount`, `lastActivityAt`, `unread`).
- **Select / Deselect:** Allow selecting and deselecting individual groups, plus quick actions (Select All, Select None, Search, Sort).
- **Persistence:** Persist discovered groups and selected group IDs in `chrome.storage.local`.
- **Graceful Handling:** Handle renamed, unavailable, or removed groups without crashing the run.

## Feature 2: Message Reading & Link Extraction
- **Reading Boundary:** Read messages in each selected group from newest backward until hitting:
  - User's own non-link message (cutoff boundary), OR
  - Previously processed message / timestamp boundary, OR
  - Fallback time window (configurable, default 25 hours), OR
  - `maxMessages` / `maxScrollSec` safety limits.
- **Link Extraction & Normalization:**
  - Extract X/Twitter post URLs (`x.com`, `twitter.com`, and common mirror domains like `fxtwitter.com`, `vxtwitter.com`, `fixupx.com`).
  - Resolve `t.co` shortlinks (with local cache) when possible; keep unresolved shortlinks in the queue as `NEEDS_ATTENTION` / `PENDING` until resolved or skipped.
  - Normalize to canonical `https://x.com/<handle>/status/<tweetId>` (or `https://x.com/i/status/<tweetId>`).
  - Ignore unrelated links and optionally filter self-posts (`includeSelfPosts`).
  - Deduplicate by `tweetId` while preserving all source group references.

## Feature 3: Repost Queue
- **Queue States:**
  - `PENDING` — Ready to be processed.
  - `PROCESSING` — Currently being opened/reposted.
  - `COMPLETED` — Successfully reposted (or already reposted when `redoReposted` is off).
  - `FAILED` — Failed after bounded attempt; records error details.
  - `NEEDS_ATTENTION` — Requires manual inspection (unavailable post, login/passcode required, unverified state, unresolved shortlink, unexpected DOM).
  - `SKIPPED` — Manually skipped by the user.
- **Queue Item Fields:**
  - `id` (unique ID, e.g. `tweetId` or `u:<hash>`)
  - `postUrl` (canonical URL)
  - `tweetId` (nullable for unresolved shortlinks)
  - `handle` (author handle if known)
  - `sourceGroupId` (primary source group ID) and `sourceGroupIds`
  - `status` (`PENDING | PROCESSING | COMPLETED | FAILED | NEEDS_ATTENTION | SKIPPED`)
  - `createdAt` (creation timestamp)
  - `processedAt` (processing timestamp, nullable)
  - `retryCount` (number)
  - `error` (error message/code, nullable)
- **Requirements:**
  - Sequential processing.
  - Duplicate detection and history tracking so completed posts are not repeated unintentionally.
  - Persist queue state in `chrome.storage.local`.
  - Support stopping and resuming without losing progress or repeating completed items.

## Feature 4: Repost Execution
1. Take the next `PENDING` item.
2. Mark it `PROCESSING` and navigate the active X tab to `postUrl`.
3. Verify page health (not login wall, not locked, not deleted/unavailable).
4. Inspect the focal post's repost button state (`reposted` vs `not-reposted`).
5. If `not-reposted`, click Repost and confirm in the menu; if `reposted` and `redoReposted` is enabled, undo repost, verify `not-reposted`, then repost and verify `reposted`; if `reposted` and `redoReposted` is disabled, mark `COMPLETED`.
6. Verify resulting DOM state before updating queue status.
7. Move to the next `PENDING` item.

## Feature 5: Start / Stop / Resume
- **Controls:** Start, Stop, Resume, Clear Queue/Progress.
- **Live Status:** Current phase (`idle`, `scanning`, `collecting`, `reposting`, `finishing`, `paused`, `stopped`), active group/post, and counts (`total`, `completed`, `pending`, `failed`, `needsAttention`, `skipped`).
- Stopping halts active work cleanly without destroying the queue.
- Resuming continues from remaining `PENDING` items without repeating `COMPLETED` items.

## Feature 6: Needs Attention
- Dedicated section/filter listing items in `NEEDS_ATTENTION` or `FAILED` with their error reason and source group.
- Actions: Open in X, Retry (moves back to `PENDING`), Mark Completed, or Skip.

## Feature 7: Completion Message
- Configurable template (e.g. `Done All ✅` with `{count}`, `{group}`, `{date}` placeholders).
- Disabled or gated by explicit setting (`sendCompletionMessage` + `onlySendWhenComplete`).
- Only sends when all items in the group are handled (`COMPLETED` or `SKIPPED`) and the chat composer is available.

## Feature 8: Manual Repost
- Users can process a single item directly from the queue ("Repost Now" / "Open Post") without starting the full queue.

## Feature 9: Data Saver (Network-Level Media Blocking)
- **Active-Session Media Blocking:** Uses Chrome `declarativeNetRequest` session rules (`updateSessionRules`) during an active execution session (when Data Saver is enabled) to block image and video requests (`pbs.twimg.com`, `video.twimg.com`, plus `image` and `media` resource types initiated by `x.com`/`twitter.com`).
- **Clean Restoration:** Removes all Data Saver session rules immediately when execution stops, completes, or errors, restoring normal X media loading without altering user X preferences.
- **Toggle Setting:** User-configurable enable/disable toggle persisted in `chrome.storage.local`.
- **Verification:** Verified via unit tests on rule generation/lifecycle and a Playwright network-interception test measuring blocked media requests vs normal loading.

## Feature 10: Local Configuration Key (No Licensing)
- Local config constant `APP_CONFIG = { APP_KEY: "DEV-LOCAL-001", REQUIRE_KEY: false }` isolated in `src/modules/entitlements/`.
- Zero network license checks, payments, or feature gates.
