# VAULT — Private Financial Operating System

VAULT is a private, single-owner personal finance web application and API built with Next.js App Router, TypeScript, Tailwind CSS, Prisma ORM, and PostgreSQL (Neon).

## Phase 0 Scope

Phase 0 establishes the core application foundation:
- Next.js App Router + TypeScript + Tailwind CSS v4 configured with VAULT Stitch design tokens
- Responsive shared shell matching the Stitch design (desktop `240px` sidebar, tablet `68px` compact icon rail + drawer, desktop top bar, mobile top bar, mobile 5-slot bottom navigation + `More` sheet)
- Reusable UI primitives (`Badge`, `Button`, `Card`, `AccountInteractiveCard`, `InputField`, `DataTable`, `BottomSheet`, `MaterialIcon`)
- PostgreSQL + Prisma schema using `BIGINT` integer paise for all monetary columns, plus initial SQL migration and baseline seed script
- Service layer (`src/services/`) and Zod validation (`src/lib/validation/`) separated from React UI
- Owner-only authentication (`bcryptjs` passphrase hash, signed HTTP-only session cookie, session expiration, login rate limiting, and `Authorization: Bearer` support for future mobile clients)

---

## Environment Variables

Copy `.env.example` to `.env` before running locally:

```bash
cp .env.example .env
```

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes (for DB) | Neon or local PostgreSQL connection string (`postgresql://...?sslmode=require`). |
| `VAULT_OWNER_NAME` | No | Owner display name (defaults to `Dinesh`). |
| `VAULT_OWNER_INITIALS` | No | Avatar monogram shown in header (defaults to `DK`). |
| `VAULT_PASSWORD_HASH` | Yes (for login) | Bcrypt hash of the owner passphrase. |
| `VAULT_SESSION_SECRET` | Yes (for login) | Random HMAC signing secret (minimum 32 characters). |
| `VAULT_SESSION_TTL_SECONDS` | No | Session lifetime in seconds (defaults to `604800`, 7 days). |
| `VAULT_LOGIN_RATE_LIMIT_MAX` | No | Max failed unlock attempts per window (defaults to `5`). |
| `VAULT_LOGIN_RATE_LIMIT_WINDOW_SECONDS` | No | Rate-limit window in seconds (defaults to `900`). |

Generate credentials locally with Node.js:

```bash
# Generate VAULT_SESSION_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# Generate VAULT_PASSWORD_HASH
node -e "const bcrypt = require('bcryptjs'); console.log(bcrypt.hashSync('your-passphrase', 12));"
```

---

## Local Setup

1. Install dependencies:

```bash
npm install
```

2. Configure `.env` using the values above.

3. Generate the Prisma client and apply the initial PostgreSQL migration to Neon / PostgreSQL:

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

## API Endpoints (Phase 0–4)

- `GET /api/health` — Public service & PostgreSQL connectivity health check
- `POST /api/auth/login` — Rate-limited owner unlock (`clientType: "web"` sets HTTP-only cookie; `clientType: "mobile"` returns bearer token)
- `POST /api/auth/logout` — Clears web HTTP-only session cookie
- `GET /api/auth/session` — Returns active session metadata (accepts HTTP-only cookie or `Authorization: Bearer <token>`)
- `GET /api/overview?month=YYYY-MM` — Overview summary, monthly cashflow totals, daily spend series, active accounts, and recent entries
- `GET /api/accounts` / `POST /api/accounts` / `PATCH /api/accounts/[id]` — Accounts with integer-paise balance calculations (`SBI`, `Cash`, `PhonePe Wallet`, `Airtel Account`, etc.)
- `GET /api/categories` / `POST /api/categories` / `PATCH /api/categories/[id]` — Hierarchical categories and subcategories
- `GET /api/transactions?month=YYYY-MM&accountId=...&categoryId=...` / `POST /api/transactions` / `GET|PATCH|DELETE /api/transactions/[id]` — Expenses (including shared splits & external payers), income, single-row transfers, and soft deletion
- `GET /api/people` / `POST /api/people` / `PATCH /api/people/[id]` — People management for shared expenses and settlements
- `GET /api/settlements` / `POST /api/settlements` / `DELETE /api/settlements/[id]` — Settlements with automatic oldest-share FIFO allocation
- `GET /api/settlements/people/[personId]` — Per-person share & settlement allocation breakdown
- `GET /api/reconciliation` / `POST /api/reconciliation` — Opening balance reconciliation report, latest import batch summary, and pending import review items
- `GET /api/merge/review` / `POST /api/merge/review/[id]` — Expenses workbook merge review queue and manual resolution (`MERGE_INTO_TRANSACTION`, `CREATE_NEW`, `DISMISS`)
- `GET /api/trips` / `POST /api/trips` — Trip/event listing (seeded from workbook history) and creation
- `GET /api/transactions/export?month=YYYY-MM&accountId=...&categoryId=...` — CSV export with readable INR amounts from integer paise
- `GET /api/settings/vault` / `PATCH /api/settings/vault` — Monthly reserve setting for Safe-to-Spend
- `GET /api/accounts/[id]/adjustments` / `POST /api/accounts/[id]/adjustments` — Account history and internal reconciliation adjustments with required notes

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
   - [`.github/workflows/daily-backup.yml`](.github/workflows/daily-backup.yml) runs `npm run backup:db -- --verify-restore` daily (`03:00 IST`) when `DATABASE_URL` and `DATABASE_URL_UNPOOLED` are configured in GitHub Repository Secrets. It uploads the `/backups/` folder as a GitHub Actions artifact (encrypted at rest by GitHub, 14-day retention) without committing dumps to Git — **keep the GitHub repository private**.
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

1. Connect the GitHub repository (`Dinesh8778/vault`) in Vercel (or run `npx vercel@latest --prod` after `npx vercel login`).
2. Configure **Build Command**: `npx prisma migrate deploy && npm run build` (or run `npx prisma migrate deploy` securely before/during release).
3. Configure **Production Environment Variables** in Vercel:
   - `DATABASE_URL` (Neon pooled URL)
   - `DATABASE_URL_UNPOOLED` (Neon direct URL for migrations)
   - `VAULT_OWNER_NAME`
   - `VAULT_OWNER_INITIALS`
   - `VAULT_PASSWORD_HASH` (bcrypt hash)
   - `VAULT_SESSION_SECRET` (32+ random characters)
   - `VAULT_SESSION_TTL_SECONDS` (e.g., `604800`)
4. Verify live endpoints after deployment:
   - `GET /api/health` returns `{ "status": "ok", "database": "connected" }`
   - Unlock via `/login`, create/edit a transaction, inspect `/accounts` + `/settlements`, and download CSV via `/api/transactions/export`.
