# Known Limitations & Risks

1. **X (Twitter) DOM Volatility:**
   - X's web app (`x.com` / `twitter.com`) uses obfuscated/utility CSS classes and periodically changes `data-testid` attributes and Shadow DOM boundaries (especially in X Chat `/i/chat`).
   - *Mitigation:* All DOM selectors are centralized in `src/content/selectors.ts` with multiple fallback selectors and a selector probe diagnostic.

2. **Reference Extension Remote Config Dependency:**
   - In the reference extension (`0.2.50_0`), the exact selector pack (`selectors.js`) and server-side message-selection plan (`plan-wire.js`) were delivered from a remote licensing server. Those remote payloads are not present in the local package.
   - *Mitigation:* Our independent extension uses locally defined, documented X DOM selectors and local boundary/cutoff logic.

3. **X Rate Limits & Account Restrictions:**
   - X enforces rate limits on `TweetDetail`, `CreateRetweet`, and `DeleteRetweet`, and may restrict or withhold posts by region/age/account status.
   - This extension intentionally does **not** attempt to bypass rate limits or anti-bot protections.

4. **t.co Shortlink Resolution:**
   - Resolving `t.co` links requires network requests to `https://t.co/*` (which may fail offline or if blocked). Unresolved shortlinks are placed in `NEEDS_ATTENTION` rather than silently dropped.

5. **Data Saver Scope:**
   - `declarativeNetRequest` blocks `image` and `media` requests from `pbs.twimg.com` / `video.twimg.com` and X media resource types during active execution. Inline SVG icons and base64/data URIs already embedded in HTML/JS bundles are not network requests and are unaffected.
   - If a user keeps an X tab open after Data Saver is enabled, cached images already in memory/disk cache may still display until navigated/reloaded.

6. **Automated Browser Testing Scope:**
   - Live X mass-automation is intentionally not run against real user groups.
   - Real Chrome browser and DevTools Network testing were not executed in this environment (`Skip Automated Browser Testing`), so live X DOM selectors and live `declarativeNetRequest` byte-savings remain to be manually verified in Chrome using the steps in `docs/phase1-validation-report.md`.
