# VAULT Deployment Guide (Vercel + Neon PostgreSQL)

This guide lists the required Vercel environment variables and the exact manual order of operations for running `prisma migrate deploy` before deploying VAULT.

---

## 1. Required Vercel Environment Variables

Configure these in **Vercel Project Settings -> Environment Variables** (Production scope):

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | **Yes** | Neon **pooled** connection string (`-pooler` hostname, `?sslmode=require`). Used by Next.js runtime API route handlers and Server Components. |
| `DATABASE_URL_UNPOOLED` | **Yes** | Neon **direct (unpooled)** connection string (no `-pooler`). Used by `prisma migrate deploy` and `pg_dump`. |
| `VAULT_PASSWORD_HASH` | **Yes** | Bcrypt hash of the owner passphrase (`$2a$` / `$2b$` prefix). Never set this in any `NEXT_PUBLIC_*` variable. |
| `VAULT_SESSION_SECRET` | **Yes** | Random HMAC-SHA256 signing secret, **minimum 32 characters** (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). |
| `VAULT_OWNER_NAME` | Optional | Owner display name (defaults to `Dinesh`). |
| `VAULT_OWNER_INITIALS` | Optional | 1–4 character header monogram (defaults to `DK`). |
| `VAULT_SESSION_TTL_SECONDS` | Optional | Cookie/Bearer session lifetime in seconds (defaults to `604800` = 7 days). |
| `VAULT_LOGIN_RATE_LIMIT_MAX` | Optional | Max failed login attempts per IP window (defaults to `5`). |
| `VAULT_LOGIN_RATE_LIMIT_WINDOW_SECONDS` | Optional | Login rate-limit window in seconds (defaults to `900` = 15 minutes). |

Optional Neon metadata (populated when linking via Neon CLI):
- `NEON_BRANCH` (e.g., `production`)
- `NEON_BRANCH_ID`
- `NEON_FUNCTION_HOST_SUFFIX`

> Security note: **Do not** prefix any secret or database URL with `NEXT_PUBLIC_`. Client components never import `@/lib/db` or `@/lib/env`.

---

## 2. Exact Order of Steps for Running `prisma migrate deploy` by Hand

Run migrations manually against your target Neon branch **before** shipping new application code that expects updated columns/tables:

1. **Take a pre-migration backup snapshot of the target branch**:

   ```bash
   neon snapshots create --project-id sparkling-snow-33626767 --branch production --name pre-migrate-$(date -u +%Y%m%d%H%M)
   ```

   *(Optionally also run `npm run backup:db` against the branch so a local dated dump exists in `/backups/`.)*

2. **Test the migration on the `dev` branch first**:

   ```bash
   # Fetch dev connection strings
   export DATABASE_URL="$(neon connection-string dev --project-id sparkling-snow-33626767 --pooled)"
   export DATABASE_URL_UNPOOLED="$(neon connection-string dev --project-id sparkling-snow-33626767)"

   npx prisma migrate status
   npx prisma migrate deploy
   ```

3. **Verify application tests and build pass against `dev`**:

   ```bash
   npm run db:generate
   npm run typecheck
   npm run lint
   npm run test
   npm run build
   ```

4. **Export the target (`production`) unpooled and pooled connection strings explicitly in your shell** (so Prisma's `directUrl` uses `DATABASE_URL_UNPOOLED`):

   PowerShell:

   ```powershell
   $env:DATABASE_URL = (neon connection-string production --project-id sparkling-snow-33626767 --pooled | Out-String).Trim()
   $env:DATABASE_URL_UNPOOLED = (neon connection-string production --project-id sparkling-snow-33626767 | Out-String).Trim()
   ```

   Unix / macOS:

   ```bash
   export DATABASE_URL="$(neon connection-string production --project-id sparkling-snow-33626767 --pooled)"
   export DATABASE_URL_UNPOOLED="$(neon connection-string production --project-id sparkling-snow-33626767)"
   ```

5. **Inspect pending migrations before applying**:

   ```bash
   npx prisma migrate status
   ```

   Confirm only expected folders from `prisma/migrations/` are listed as pending, and zero drift/failed migrations exist.

6. **Apply pending migrations cleanly by hand**:

   ```bash
   npx prisma migrate deploy
   ```

7. **Confirm clean schema status after deployment**:

   ```bash
   npx prisma migrate status
   ```

   Verify it reports `Database schema is up to date!`.

8. **Deploy the matching Vercel release & run smoke checks**:
   - Trigger or push the Vercel deployment after `prisma migrate deploy` completes.
   - Verify `GET /api/health` returns `200` with `{ "status": "ok", "database": "connected" }`.
   - Verify `/login` -> `/` -> `/transactions` -> `/accounts` -> `/settlements` -> `/api/transactions/export`.
