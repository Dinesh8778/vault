# VAULT — Private Financial Operating System

VAULT is a private, single-owner personal finance web application and API built with Next.js App Router, TypeScript, Tailwind CSS, Prisma ORM, and PostgreSQL (Neon).

## Phase 0 Scope

Phase 0 establishes the core application foundation:
- Next.js App Router + TypeScript + Tailwind CSS v4 configured with VAULT Stitch design tokens
- Responsive shared shell matching the Stitch design (desktop `240px` sidebar, tablet `68px` compact icon rail + drawer, desktop top bar, mobile top bar, mobile 5-slot bottom navigation + `More` sheet)
- Reusable UI primitives (`Badge`, `Button`, `Card`, `AccountInteractiveCard`, `InputField`, `DataTable`, `BottomSheet`, `MaterialIcon`)
- PostgreSQL + Prisma schema using `BIGINT` integer paise for all monetary columns, plus initial SQL migration and baseline seed script
- Service layer (`src/services/`) and Zod validation (`src/lib/validation/`) separated from React UI
- Owner-only authentication (`bcryptjs` passphrase hash, signed HTTP-only session cookie, session expiration, and login rate limiting)

---

## Environment Variables

Copy `.env.example` to `.env` before running locally:

```bash
cp .env.example .env
```

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Pooled Neon runtime connection with TLS. |
| `DIRECT_URL` | Yes | Matching direct connection for Prisma migrations. |
| `VAULT_OWNER_NAME` | No | Owner display name (defaults to `Dinesh`). |
| `VAULT_OWNER_INITIALS` | No | Avatar monogram shown in header (defaults to `DK`). |
| `VAULT_PASSWORD_HASH` | Yes (for login) | Bcrypt hash of the owner passphrase. |
| `VAULT_SESSION_SECRET` | Yes (for login) | Random HMAC signing secret (minimum 32 characters). |
| `VAULT_SESSION_TTL_SECONDS` | No | Session lifetime in seconds (defaults to `604800`, 7 days). |
| `VAULT_LOGIN_RATE_LIMIT_MAX` | No | Max failed unlock attempts per window (defaults to `5`). |
| `VAULT_LOGIN_RATE_LIMIT_WINDOW_SECONDS` | No | Rate-limit window in seconds (defaults to `900`). |

See [the production checklist](docs/DEPLOY.md) for credential handling. Use a separate development branch for local setup. Remove blank optional entries or fill them in.

---

## Local Setup

1. Install dependencies:

```bash
npm ci
```

2. Configure `.env` using the values above.

3. Generate the Prisma client and apply migrations only to a new, isolated development database:

```bash
npx prisma generate
npx prisma migrate deploy
```

4. Optionally seed the 4 core accounts (`SBI`, `Cash`, `PhonePe Wallet`, `Airtel Account`) and categories:

```bash
node prisma/seed.ts
```

5. Start the development server:

```bash
npm run dev
```

Open `http://localhost:3000`. Unauthenticated requests redirect to `/login`.

---

## Available Scripts

- `npm run dev` — Start Next.js development server
- `npm run build` — Production build
- `npm run start` — Serve production build
- `npm run lint` — Run ESLint
- `npm run typecheck` — Run `tsc --noEmit`
- `npm run test` — Run Vitest unit tests (`tests/*.test.ts`)
- `npm run backup:db` (`db:backup` alias) — Write dated logical JSON, CSV, and `pg_dump` (when installed) backups into `/backups`
- `npm run opening:calc` — Calculate opening balances as of a given IST date from real balances without writing to the DB

---

## Status & Database Notes

- The native mobile app (`../vault-app/`) was abandoned and archived. All mobile-only auth routes, bearer token handling, and `docs/MOBILE_API.md` have been removed from the web backend.
- Authentication is web-only via the signed, HTTP-only `vault_session` cookie.
- The `MobileSession` and `MobileAuthRateLimit` tables and migration `0008_mobile_sessions` are intentionally kept in the schema/database (no drop migration).
- Migration `0009_transaction_idempotency` adds the optional nullable unique `clientRequestId` UUID column on `Transaction` for idempotent `POST /api/transactions` creates.

---

## API Endpoints

All routes except `/api/health` and `/api/auth/login` require the signed `vault_session` cookie (`Authorization: Bearer` headers are rejected with `401`). All `GET` routes are read-only. Removed `/api/auth/mobile/*` paths return `404`.

| Route | Methods | Auth | Purpose |
| --- | --- | --- | --- |
| `/api/health` | `GET` | Public | Minimal `{ status, timestamp }` health check (`200` ok, `503` degraded) |
| `/api/auth/login` | `POST` | Public (passphrase) | Rate-limited web login (`clientType: "web"`, default); sets HTTP-only `vault_session` cookie |
| `/api/auth/logout` | `POST` | Cookie | Clears the `vault_session` cookie |
| `/api/auth/session` | `GET` | Cookie | Returns active session metadata |
| `/api/overview` | `GET` | Cookie | Month summary, balances, safe-to-spend, and recent activity |
| `/api/accounts` | `GET`, `POST` | Cookie | List/create accounts (integer-paise balances) |
| `/api/accounts/[id]` | `PATCH`, `DELETE` | Cookie | Edit/delete account with safeguards |
| `/api/accounts/[id]/adjustments` | `GET`, `POST` | Cookie | Account adjustment history and reconciliation adjustments |
| `/api/categories` | `GET`, `POST` | Cookie | List/create hierarchical categories and subcategories |
| `/api/categories/[id]` | `PATCH`, `DELETE` | Cookie | Edit/delete category |
| `/api/people` | `GET`, `POST` | Cookie | List/create people for shared expenses and settlements |
| `/api/people/[id]` | `PATCH`, `DELETE` | Cookie | Edit/delete person |
| `/api/transactions` | `GET`, `POST` | Cookie | Filtered cursor ledger and transaction create (supports optional `clientRequestId` UUID idempotency) |
| `/api/transactions/[id]` | `GET`, `PATCH`, `DELETE` | Cookie | Transaction detail, edit, and soft delete |
| `/api/transactions/export` | `GET` | Cookie | CSV export with INR formatting from integer paise |
| `/api/settlements` | `GET`, `POST` | Cookie | Shared expense obligations and FIFO settlements |
| `/api/settlements/[id]` | `DELETE` | Cookie | Remove settlement payment and allocations |
| `/api/settlements/people/[personId]` | `GET` | Cookie | Per-person share, settlement, and advance history |
| `/api/settlements/shares/[id]` | `DELETE` | Cookie | Remove eligible unallocated share |
| `/api/advances` | `GET`, `POST` | Cookie | List/create lending advances |
| `/api/advances/[id]` | `DELETE` | Cookie | Guarded soft delete of an advance |
| `/api/advances/repayments` | `POST` | Cookie | Record FIFO advance repayment |
| `/api/advances/repayments/[id]` | `DELETE` | Cookie | Soft delete advance repayment |
| `/api/trips` | `GET`, `POST` | Cookie | List/create trip events (default trips are seeded by `prisma/seed.ts`) |
| `/api/reconciliation` | `GET`, `POST` | Cookie | Reconciliation report and opening reconciliation |
| `/api/merge/review` | `GET` | Cookie | Workbook merge review queue |
| `/api/merge/review/[id]` | `POST` | Cookie | Resolve merge review item (`MERGE_INTO_TRANSACTION`, `CREATE_NEW`, `DISMISS`) |
| `/api/settings/vault` | `GET`, `PATCH` | Cookie | Monthly reserve setting for Safe-to-Spend |
| `/api/excel/export` | `GET` | Cookie | Excel workbook export |
| `/api/excel/import/inspect` | `POST` | Cookie | Validate and preview Excel workbook upload |
| `/api/excel/import/commit` | `POST` | Cookie | Commit validated Excel workbook import |
| `/api/excel/import/history` | `GET` | Cookie | List Excel import history |

---

## Operating the App

- **Run migrations on production:** Migrations are intentionally separate from Vercel builds/previews. Back up first, rehearse on an isolated Neon branch, verify pending SQL, then run `npx prisma migrate deploy` against the production `DIRECT_URL` (unpooled TLS URL) and verify with `npx prisma migrate status`. Never run `prisma migrate dev`, reset, or seed production. See [docs/DEPLOY.md](docs/DEPLOY.md).
- **Back up the database:** Run `npm run backup:db -- --verify-restore` locally to create a SHA-256 verified JSON snapshot, CSV recovery export, and optional `pg_dump` custom archive in `/backups` (gitignored). Automated daily backups run via [`.github/workflows/daily-backup.yml`](.github/workflows/daily-backup.yml). See [docs/BACKUP.md](docs/BACKUP.md).
- **Rotate the password hash (`VAULT_PASSWORD_HASH`):** Generate a new bcrypt hash (cost 12) for the new passphrase and update `VAULT_PASSWORD_HASH` in Vercel **Project Settings > Environment Variables > Production** (raw hash without quotes; escape `$` as `\$` only in local dotenv files), then redeploy. Also rotate `VAULT_SESSION_SECRET` at the same time to sign out any existing sessions.
- **Rotate the session secret (`VAULT_SESSION_SECRET`):** Generate at least 32 random bytes (hex or base64), update `VAULT_SESSION_SECRET` in Vercel Production, and redeploy. Changing this value immediately invalidates all existing `vault_session` cookies.

---

## One-Time Money Manager Import (Phase 2)

1. Copy `config/opening-balances.example.json` to a local config file (e.g. `opening-balances.json`) and set `cutoffDate` (`YYYY-MM-DD`) plus known `openingBalanceRupees` and `realBalanceRupees` per account (leave unknown values `null`; VAULT will never invent opening balances and will flag missing accounts for reconciliation).

2. Preview with `--dry-run`:

```bash
npm run import:money-manager -- --file "C:\path\to\Money Manager_11-12-26.xlsx" --cutoff-date 2026-01-01 --dry-run
```

3. Run the import against PostgreSQL (re-running is idempotent via `sourceFile + sourceSheet + sourceRow` unique identity):

```bash
npm run import:money-manager -- --file "C:\path\to\Money Manager_11-12-26.xlsx" --config opening-balances.json
```

---

## Expenses Workbook Enrichment Merge (Phase 4)

VAULT treats the Money Manager workbook as the primary ledger and enriches existing transactions with travel routes, trip events, food places/items, wallet counterparty context, and clear shared-expense splits from `.\data\Expenses.xlsx` without creating duplicate entries:

1. Preview matches, ambiguous candidates, and unmatched rows (defaults to dry-run, also writes `/reports/expenses-review.csv` if rows exist):

```bash
npm run merge:expenses -- --file=./data/Expenses.xlsx
```

2. Apply enrichment against PostgreSQL with `--apply` (fails automatically if any gross total, account balance, or transaction count changes; re-running is idempotent via `extra.expensesMerge.sources`):

```bash
npm run merge:expenses -- --apply --file=./data/Expenses.xlsx
```

3. Review any ambiguous or unmatched entries manually in Settings → **Workbook Merge Review** (`/settings/merge-review`).

---

## Backup, Recovery & Vercel Deployment (Phase 6)

### Automated PostgreSQL Backups & Restore Procedure

1. **Neon Continuous Point-in-Time Recovery (PITR)**:
   - VAULT's Neon project (`sparkling-snow-33626767`, `production` branch) retains WAL history (`history_retention_seconds: 21600`, 6 hours on Free tier) for instant branch-based point-in-time recovery:
     ```bash
     neon branches create --project-id sparkling-snow-33626767 --parent production --name restore-verify
     neon snapshots create --project-id sparkling-snow-33626767 --branch production --name pre-change
     ```
2. **Automated Daily Logical Backups + Restore Verification**:
   - [`.github/workflows/daily-backup.yml`](.github/workflows/daily-backup.yml) runs `npm run backup:db -- --verify-restore` daily (`03:00 IST`) when `DATABASE_URL` and `DIRECT_URL` are configured in GitHub Repository Secrets. It uploads the `/backups/` folder as a GitHub Actions artifact (encrypted at rest by GitHub, 14-day retention) without committing dumps to Git — **keep the GitHub repository private**.
   - Run locally anytime to generate a SHA-256 verified JSON backup + CSV recovery file (`db:backup` is an alias for `backup:db`):
     ```bash
     npm run backup:db -- --verify-restore
     ```
3. **Read-Only Opening Balance Calculator (`opening:calc`)**:
   - Compute opening balances backward from known real balances as of an IST date (`YYYY-MM-DD`, end of day) across active transactions, settlements, and adjustments in integer paise without writing to PostgreSQL, and write a config JSON ready for `import:money-manager`:
     ```bash
     npm run opening:calc -- --as-of=2026-03-31 --SBI=12345.67 --Cash=200 --"PhonePe Wallet"=80 --"Airtel Account"=10
     ```
4. **CSV Export Recovery**:
   - Export filtered or full transaction history anytime via `/transactions` (**Export CSV**) or `GET /api/transactions/export`.

### Vercel Production Deployment

Follow the [production environment and release checklist](docs/DEPLOY.md). Use the Next.js preset and the default npm build. Keep migration application separate from builds and previews.
