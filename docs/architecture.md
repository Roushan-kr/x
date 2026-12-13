# Architecture — Automatic Group RT (Improved)

## 1. High-Level Separation of Responsibilities

```text
┌───────────────────────────┐
│     Popup / Side Panel    │  React + Tailwind + Zustand
│   (src/popup/App.tsx)     │  Reads storage & broadcasts, sends commands
└─────────────┬─────────────┘
              │ chrome.runtime.sendMessage / storage.onChanged
              ▼
┌───────────────────────────┐
│ Background Service Worker │  ExecutionManager + QueueManager + DataSaver
│  (src/background/*.ts)    │  Owns lifecycle, tab navigation, DNR rules
└─────────────┬─────────────┘
              │ chrome.tabs.sendMessage
              ▼
┌───────────────────────────┐
│      Content Scripts      │  GroupReader + PostExtractor + RepostController
│   (src/content/*.ts)      │  DOM reading, link extraction, UI clicks
└───────────────────────────┘
```

---

## 2. Directory Layout

```text
src/
├── background/
│   ├── index.ts              # Service worker entry, message router, alarm/tab listeners
│   ├── queue-manager.ts      # Queue state transitions, deduplication, persistence
│   └── execution-manager.ts  # Collect -> Repost -> Completion lifecycle & stop/resume
├── content/
│   ├── index.ts              # Content script message listener & route awareness
│   ├── selectors.ts          # Local resilient X DOM selector registry & probe
│   ├── group-reader.ts       # Inbox group scanning & chat message scrolling/reading
│   ├── post-extractor.ts     # Message boundary & link extraction integration
│   ├── repost-controller.ts  # Post page health check, repost/undo-repost & verification
│   └── media-controller.ts   # Optional lightweight DOM media placeholder indicator
├── popup/
│   ├── App.tsx               # Main popup/side-panel shell & tabs
│   ├── store.ts              # Zustand store synced with chrome.storage.local
│   ├── components/           # Reusable UI components
│   └── pages/                # Groups, Queue, NeedsAttention, Settings
├── modules/
│   ├── groups/               # Group types & helpers
│   ├── queue/                # Pure queue state machine & sorting/filtering
│   ├── repost/               # Post URL normalization, link extraction, cutoff logic
│   ├── data-saver/           # declarativeNetRequest rule builder & session manager
│   ├── storage/              # StorageAdapter interface + ChromeLocalStorageAdapter
│   └── entitlements/         # Local APP_CONFIG placeholder (no licensing backend)
├── shared/
│   ├── types/                # Shared TypeScript interfaces (QueueItem, Group, Settings, RunState)
│   ├── constants/            # Defaults, storage keys, DNR rule IDs
│   └── messaging/            # Typed chrome.runtime message envelopes
└── manifest/
    └── manifest.ts           # MV3 manifest definition for CRXJS
```

---

## 3. Storage Layer Abstraction

`src/modules/storage/` defines a `StorageAdapter` interface (`get`, `set`, `update`, `remove`, `onChanged`) implemented by `ChromeLocalStorageAdapter` using `chrome.storage.local` (and an `InMemoryStorageAdapter` for unit tests).

Keys stored in `chrome.storage.local`:
- `agr:groups` — Map of discovered groups by ID
- `agr:selectedGroupIds` — Ordered array of selected group IDs
- `agr:queue` — Map/array of `QueueItem` records
- `agr:processedPostIds` — Map of `tweetId -> { state, processedAt }` for deduplication
- `agr:history` — Bounded execution history entries
- `agr:settings` — User preferences (delays, Data Saver, completion message, etc.)
- `agr:executionState` — Current run status (`idle | running | stopped | completed | error`), active group/item, and recovery metadata
- `agr:appConfig` — Local configuration key metadata

---

## 4. Data Saver Architecture (MV3 `declarativeNetRequest`)

To reliably prevent image and video downloads during active execution:
1. When an execution session starts **and** `settings.dataSaverEnabled` is `true`, `DataSaverManager` calls `chrome.declarativeNetRequest.updateSessionRules` with rules blocking:
   - `pbs.twimg.com` and `video.twimg.com` for `resourceTypes: ["image", "media", "xmlhttprequest", "other"]` initiated by `x.com` / `twitter.com` (scoped to the execution tab when a tab ID is active, or all X tabs during the session).
   - `resourceTypes: ["image", "media"]` on `x.com` / `twitter.com` initiated by `x.com` / `twitter.com`.
2. When execution stops, finishes, or encounters a fatal error (and on service worker startup recovery if no run is active), `DataSaverManager.disable()` removes all Data Saver session rule IDs.
3. Because `declarativeNetRequest` operates at the browser network stack before requests are dispatched, bandwidth is genuinely saved and X's own settings/cookies are never modified.
