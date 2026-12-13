# Reference Extension Analysis — Automatic Group RT (v0.2.50)

Inspected directory:
`C:\Users\ROUSHAN\AppData\Local\Google\Chrome\User Data\Default\Extensions\npciagjhffaihmjniklbknmllfkpdpko\0.2.50_0`

> **Note:** No reference source code was modified or copied. Where behavior depended on remote license-server payloads (such as the selector pack or server-side message-picking plan), that dependency is explicitly marked as **external/unknown** below.

---

## 1. Directory Structure & Components

- `manifest.json` — MV3 manifest (min Chrome 114).
- `background.js` — Service worker (ES module) coordinating group scanning, collection runs, sequential reposting, completion messages, rate-limit tracking, and `declarativeNetRequest` Data Saver rules.
- `content-common.js`, `content-chat.js`, `content-status.js` — Content scripts injected on `https://x.com/*` and `https://twitter.com/*` at `document_idle`.
- `xchat-db.js` — Reads X Chat's local OPFS SQLite database (`chat_<userId>.db`, CBOR-encoded message payloads) as a "Turbo scan" fallback/supplement.
- `selectors.js`, `linkParser.js`, `cutoff.js`, `queue.js`, `storage.js`, `messages.js` — UMD/global shared logic modules.
- `mobile/src/browser-policy.js` — Host/route guards (`isX`, `isSignIn`, `canAutomate`) and `declarativeNetRequest` rule builders (`postExtraRules`, `POST_RULE_IDS`).
- `overlay.js`, `guide.js` — Floating in-page controls on X.
- `panel/` — Side panel UI (`panel.html`, `panel.js`, `panel.css`, `api.js`, `dom.js`, `icons.js`) with views: `groupsView.js`, `queueView.js`, `historyView.js`, `settingsView.js`, `licenseView.js`, `vpnControl.js`, `resetControl.js`, `guideDialog.js`.
- `auth.js`, `license-config.js`, `license-crypto.js`, `plan-wire.js` — Licensing, RSA/ECDSA verification, and server-side plan wire encoding.

---

## 2. Manifest, Permissions & Host Permissions

- **Manifest Version:** 3 (`minimum_chrome_version: "114"`)
- **UI Entry:** `side_panel.default_path = "panel/panel.html"` (falls back to popup if `sidePanel` unavailable).
- **Permissions:**
  - `storage` (`chrome.storage.local` and `chrome.storage.session`)
  - `tabs` (tab querying, navigation, zoom reset during reading)
  - `scripting` (injecting content scripts, `MAIN` world `history.pushState` in-app navigation, scroll-lock helper)
  - `webRequest` (reading X response headers for `x-rate-limit-remaining` / `x-rate-limit-reset`, and observing `t.co` redirects)
  - `alarms` (service worker keepalive and periodic Data Saver check)
  - `sidePanel`
  - `declarativeNetRequest` (blocking images, videos, fonts, and extra GraphQL queries)
  - `browsingData` (clearing X Chat OPFS/cache storage on user request)
- **Host Permissions:**
  - `https://x.com/*`, `https://*.x.com/*`
  - `https://twitter.com/*`, `https://*.twitter.com/*`
  - `https://t.co/*`

---

## 3. Storage & Data Structures

- **`chrome.storage.local`** (scoped per `gq:<licenseId>:<handle>:<name>` plus global keys):
  - Global: `gq:dataSaver` (boolean), `gq:tcoCache` (7-day TTL shortlink resolution cache), `gq:schemaVersion`, `gq:lastScope`.
  - Scoped: `settings`, `groups`, `selectedGroups`, `lastOwnMessageAt`, `run`, `queue`, `history` (14-day TTL for reposted/unavailable posts), `progress` (48-hour TTL per-group+message+tweetId), `doneMessages`, `log` (max 300 entries), `groupStats`, `otherLinks`.
- **`chrome.storage.session`**:
  - `gq:checkpoint` (collect run recovery), `gq:automation` (automation run recovery), `gq:reviewTabId`, `gq:activeScope`, `gq:reviewState`, `gq:scanState`.

---

## 4. Core Workflows Observed

### A. Group Scanning & Selection
1. Opens or focuses `https://x.com/i/chat`.
2. Waits for inbox panel / conversation rows (supporting shadow roots via `chrome.dom.openOrClosedShadowRoot` or `el.shadowRoot`).
3. Scrolls the inbox container, extracting `id`, `name`, `url`, `memberCount`, `lastActivityAt`, `unread`, and `avatarUrl` from each group row.
4. Stores discovered groups and allows filtering, sorting (recent, name, links), and quick-select presets ("New activity", "Not done in 24 h").

### B. Message Reading & Link Extraction
1. Navigates to the group chat URL, settles at the bottom, and scrolls upward until a stopping condition is met:
   - Latest message is user's own non-link message (`latest-mine`)
   - User's own non-link completion message found (`own-found` / `own-older-than-fallback`)
   - Previously processed `since` timestamp or `knownPosts` overlap reached
   - Fallback time window (`fallbackHours`, default 25h) reached
   - Top of chat (`top-reached`), `maxMessages`, or `maxScrollSec` reached
2. Extracts X post URLs (`x.com`, `twitter.com`, `fxtwitter.com`, `vxtwitter.com`, `fixupx.com`, etc.) and `t.co` shortlinks.
3. Resolves `t.co` shortlinks via `fetch(..., { redirect: "follow", credentials: "omit" })` + HTML meta/JS refresh parsing (`parseTcoBody`), caching results in `tcoCache`.
4. Normalizes post URLs to `https://x.com/<handle>/status/<tweetId>` (or `/i/status/<tweetId>`), filters out self-posts if configured, and deduplicates by `tweetId`.
5. **External/Unknown:** The reference extension sends encoded message metadata to a remote license server (`W.plan`) to select which messages belong to the active window. In our independent implementation, this boundary selection must be implemented locally.

### C. Repost Queue & Execution
1. Queue items are keyed by `tweetId` (or `u:<hash>` for unresolved shortlinks) and sorted by selected group order, then `sharedAt`, then `tweetId`.
2. Reference states: `pending`, `opened`, `reposted`, `skipped`, `done`, `already` (plus `unavailable` / `automationError` flags for Needs Attention).
3. Sequential repost execution:
   - Navigates the X tab to the post URL (using `MAIN`-world `history.pushState` + `popstate` when on the same origin, or `chrome.tabs.update`).
   - Checks page state (`ok`, `loading`, `login`, `locked`, `unavailable`, `error`).
   - Inspects the focal `<article>` (ignoring quoted posts) for `repostDone` vs `repostNotDone`.
   - If already reposted and `redoReposted` is enabled, clicks undo repost + confirm, waits for state to become `not-reposted`, then clicks repost + confirm and waits for `reposted`.
   - Marks unavailable/deleted/suspended/protected/restricted posts and records history.

### D. Completion ("Done") Message
1. Checks if all items in a group are handled (`reposted`, `done`, `skipped`, `already`).
2. Re-reads the group chat to ensure no new links arrived while reposting.
3. Renders the configured template (`{count}`, `{group}`, `{date}`), types it into the chat composer, and (in automatic mode) clicks Send / presses Enter, then verifies delivery in the message list or inbox preview.

### E. Data Saver (Image/Video Blocking)
1. **Global Dynamic Rule (`id: 9101`):** `chrome.declarativeNetRequest.updateDynamicRules` blocks `pbs.twimg.com` and `video.twimg.com` for `initiatorDomains: ["x.com", "twitter.com"]` across `resourceTypes: ["image", "media", "xmlhttprequest", "other"]` when Data Saver is enabled.
2. **Per-Tab Repost Session Rules (`ids: 9102–9110`):** `chrome.declarativeNetRequest.updateSessionRules` scoped to `tabIds: [tabId]` during active reposting additionally blocks `abs.twimg.com` fonts, `ExploreSidebar`, `SidebarUserRecommendations`, `ConnectTabTimeline`, `HomeTimeline`, `HomeLatestTimeline`, and `TweetDetail` pagination cursors, and removes those session rules immediately when reposting stops or finishes.
3. **Unknown / External:** The exact CSS selector strings in `selectors.js` and `scanKit` rules were delivered by the remote license server and are not present in the local package.
