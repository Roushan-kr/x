# Automatic Group RT (Improved)

An independent **Chrome Extension (Manifest V3)** for collecting X/Twitter post links from group chats, managing a sequential repost queue, and blocking media downloads during active execution to save data.

---

## Key Features

- **Group Scanning & Per-Group Rules:** Scan X Chat (`/i/chat`) for group conversations (filtering out 1-on-1 DMs), select groups, and configure per-group overrides.
- **Link Extraction & Deduplication:** Extracts and normalizes `x.com`, `twitter.com`, and mirror URLs, resolves `t.co` shortlinks, respects completion boundaries, and deduplicates across groups and history.
- **Reliable Repost Queue:** Supports `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`, `NEEDS_ATTENTION`, and `SKIPPED` states, exponential backoff with jitter, and crash-safe startup recovery.
- **Data Saver (MV3 `declarativeNetRequest`):** Blocks `pbs.twimg.com`, `video.twimg.com`, and image/media requests during active execution and restores normal browsing when stopped.
- **Full-Page Dashboard & Lightweight Popup:** Overview, Groups & Rules, Queue & Attention, Searchable Execution History, Diagnostics & Logs (JSON/CSV export), and Advanced Settings.
- **Beta Tester Authorization:** Optional Cloudflare Workers + D1 code-based beta access (30-day access, 20-tester cap, opaque rotating tokens).

---

## Installation (Unpacked Chrome Extension)

1. Download the latest `.zip` from [GitHub Releases](https://github.com/Roushan-kr/x/releases) (or the latest **Actions** workflow artifact) and unzip it.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the unzipped folder (or `dist/` if building locally).
5. Enter your one-time `BETA-...` activation code in the popup or Dashboard **Overview**.

---

## Local Development

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

The unpacked extension is built to `dist/`.

---

## Project Structure

```text
src/
├── background/        # Service worker, queue manager, execution manager
├── content/           # X Chat reader, link extractor, repost controller
├── dashboard/         # Full-page React + Tailwind dashboard
├── popup/             # Lightweight React + Zustand popup
├── modules/           # Storage, retry, dedup, diagnostics, data-saver, intelligence, beta-auth
├── shared/            # Types, constants, messaging
└── manifest/          # CRXJS MV3 manifest
worker/                # Cloudflare Worker + D1 migrations + local admin CLI
docs/                  # Architecture, storage schema, validation & deployment guides
```

---

## Documentation

- [Architecture](docs/architecture.md)
- [Storage Schema (v2)](docs/storage-schema.md)
- [Beta Authorization Design](docs/beta-authorization-design.md)
- [Beta Deployment Guide](docs/beta-authorization-deployment.md)
- [Beta Security & Limitations](docs/beta-authorization-security.md)
- [Phase 1.5 Validation Report](docs/phase1-validation-report.md)
- [Phase 2–4 Audit Report](docs/phase2-4-audit-report.md)

---

## License

This project is provided for **non-commercial reference and personal evaluation only**. Any commercial use or external distribution requires a written commercial license with per-user royalties. See [LICENSE](LICENSE) for full terms.
