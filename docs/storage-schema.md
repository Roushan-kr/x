# Storage Schema Documentation (Schema v2)

All persistent extension state is stored locally in `chrome.storage.local` behind `StorageAdapter` (`src/modules/storage/index.ts`).

| Key | Type | Retention / Bounds | Purpose |
|---|---|---|---|
| `agr:schemaVersion` | `number` | Permanent | Current schema version (`2`). |
| `agr:groups` | `Record<string, GroupConversation>` | Updated on scan | Discovered X Chat group conversations. |
| `agr:selectedGroupIds` | `string[]` | User-managed | Ordered list of selected group IDs. |
| `agr:groupConfigs` | `Record<string, GroupConfig>` | User-managed | Per-group overrides (enabled, maxPostsPerRun, completionTemplate, rules). |
| `agr:queue` | `Record<string, QueueItem>` | User-managed | Active repost queue with retry metadata, classification, and rule evaluation (no raw DM text). |
| `agr:processedPostIds` | `Record<string, ProcessedPostRecord>` | 14-day TTL | Canonical deduplication registry (`COMPLETED` / `UNAVAILABLE`). |
| `agr:history` | `HistoryEntry[]` | Max 500 entries | Item-level execution history events. |
| `agr:sessions` | `ExecutionSession[]` | Max 100 sessions | Session-level summaries for searchable history. |
| `agr:logs` | `DiagnosticLogEntry[]` | Configurable (`logRetentionMax`, default 500) | Structured diagnostic logs (sanitized, no tokens/cookies/DM text). |
| `agr:settings` | `UserSettings` | Permanent | Validated global preferences. |
| `agr:executionState` | `ExecutionState` | Permanent | Current session checkpoint (`sessionId`, `phase`, `stage`, `completionSentGroupIds`). |
| `agr:pacingState` | `PacingState` | Permanent | Adaptive rate-limit pacing state. |
| `agr:tcoCache` | `Record<string, TcoCacheEntry>` | 7-day TTL | Resolved `t.co` shortlink cache. |

## Migrations (`src/modules/storage/migrations.ts`)
- `runStorageMigrations()` runs idempotently on service worker startup.
- `v1 -> v2` backfills new `UserSettings` defaults, initializes `QueueItem.retry`, and initializes `ExecutionState` checkpoint arrays without discarding existing queue, history, or processed-post data.
