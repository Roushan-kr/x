# Beta Authorization — Deployment & Operations Guide

## 1. Prerequisites
- Cloudflare account (Free tier).
- Node.js 20+ and `pnpm` (or `wrangler` installed globally / via `pnpm dlx wrangler`).

---

## 2. Create D1 Database & Configure `wrangler.jsonc`

```bash
cd worker
wrangler login
wrangler d1 create agr-beta-auth-db
```

Copy the returned `database_id` into `worker/wrangler.jsonc` under `d1_databases[0].database_id`.

---

## 3. Apply D1 Migrations

```bash
# Local development database
wrangler d1 migrations apply agr-beta-auth-db --local

# Production remote database
wrangler d1 migrations apply agr-beta-auth-db --remote
```

---

## 4. Configure Worker Admin Secret

Generate a strong random secret locally (never commit it):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Upload it to Cloudflare Worker secrets:

```bash
wrangler secret put ADMIN_SECRET
```

---

## 5. Deploy the Worker

```bash
wrangler deploy
```

Note the deployed HTTPS URL (e.g. `https://agr-beta-auth.<subdomain>.workers.dev`). Update `BETA_API_BASE_URL` in `src/shared/constants/index.ts` if your subdomain differs, then rebuild the extension (`pnpm build`).

---

## 6. Local Admin CLI Usage

Set environment variables in your local shell (never store `BETA_ADMIN_SECRET` in the repo or extension):

```powershell
$env:BETA_API_URL = "https://agr-beta-auth.<subdomain>.workers.dev"
$env:BETA_ADMIN_SECRET = "<your-admin-secret>"
```

### Generate an activation code (displayed once)
```bash
node worker/cli/beta-admin.mjs create-code
```

### List active/revoked testers
```bash
node worker/cli/beta-admin.mjs list-testers
```

### Inspect a tester & their sessions
```bash
node worker/cli/beta-admin.mjs inspect-tester <testerId>
```

### Revoke a tester immediately
```bash
node worker/cli/beta-admin.mjs revoke-tester <testerId>
```

### Revoke an unused activation code
```bash
node worker/cli/beta-admin.mjs revoke-code <codeId>
```

---

## 7. Troubleshooting

- **`401 ADMIN_UNAUTHORIZED`:** Verify `BETA_ADMIN_SECRET` matches `wrangler secret put ADMIN_SECRET`.
- **`403 TESTER_LIMIT_REACHED`:** 20 active non-expired testers already exist. Revoke an inactive tester or wait for 30-day expiry.
- **Extension says `Offline or network error`:** Ensure `BETA_API_BASE_URL` in `src/shared/constants/index.ts` matches your deployed `*.workers.dev` HTTPS URL and is covered by `host_permissions` in `src/manifest/manifest.ts`.

---

## 8. Estimated Monthly Infrastructure Cost (Cloudflare Free Tier)

For ≤ 20 active beta testers:
- **Workers Free Plan:** 100,000 requests/day included (20 testers validating every 15 minutes ≈ ~1,920 requests/day max, < 2% of free quota).
- **D1 Free Plan:** 5 million reads/day, 100,000 writes/day, 5 GB storage included (20 testers use < 0.1% of free quota).
- **Estimated monthly cost:** **\$0.00/month** on Cloudflare Free Tier.
