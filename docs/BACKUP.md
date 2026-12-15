# VAULT Backup & Recovery Guide

This guide covers PostgreSQL backups on Neon, branch-based recovery, CSV recovery, and the local `backup:db` script.

---

## 1. Local Dated Backup (`npm run backup:db`)

Run VAULT's backup script against your configured environment (`.env.local` or exported Neon dev/production URLs):

```bash
npm run backup:db
```

What this does (`scripts/backup-db.ts`):
1. Connects via Prisma and snapshots the financial and settings tables in one repeatable-read transaction (`VaultSettings`, `Account`, `Category`, `TripEvent`, `Person`, `Transaction`, `TransactionShare`, `Settlement`, `SettlementAllocation`, `AccountAdjustment`, import batches and reviews, advances, repayments and advance allocations) as bigint-safe JSON into `/backups/vault-backup-<ISO-timestamp>.json` (prints its SHA-256 checksum).
2. Writes a ledger CSV recovery file to `/backups/vault-transactions-<ISO-timestamp>.csv` using VAULT's integer-paise-to-INR formatter (`formatTransactionsCsv`).
3. When `pg_dump` is installed on `PATH`, uses `DIRECT_URL` (also accepts the legacy unpooled backup variable) to write a compressed PostgreSQL custom archive to `/backups/vault-pgdump-<ISO-timestamp>.dump`.

The backup script excludes mobile session and rate-limit rows from both the JSON snapshot and the PostgreSQL archive. A branch clone, point-in-time restore, or full manual dump can contain those rows. Clear both auth tables on the restored database before allowing client traffic so old sessions cannot resume.

Pass `--verify-restore` to also replay all SQL migrations into an isolated in-memory PGlite database and assert table row-count parity:

```bash
npm run backup:db -- --verify-restore
```

> `/backups/` is listed in `.gitignore` so database dumps and snapshots are never committed to Git.

---

## 2. Exporting a Neon Branch with `pg_dump` (Unpooled Connection String)

Always use the **unpooled (direct)** connection string (`DIRECT_URL`, without `-pooler` in the hostname) for `pg_dump` and `pg_restore`, because PgBouncer transaction pooling does not support all `pg_dump` session semantics.

### Retrieve the unpooled URL with the Neon CLI

```bash
# Development branch
neon connection-string dev --project-id sparkling-snow-33626767

# Production branch
neon connection-string production --project-id sparkling-snow-33626767
```

### Run `pg_dump`

Unix / macOS / Git Bash:

```bash
mkdir -p backups
STAMP=$(date -u +%Y-%m-%d_%H-%M-%S)
export DIRECT_URL="$(neon connection-string production --project-id sparkling-snow-33626767)"

pg_dump \
  --format=custom \
  --no-owner \
  --no-privileges \
  --file="backups/vault-${STAMP}.dump" \
  "$DIRECT_URL"
```

Windows PowerShell:

```powershell
New-Item -ItemType Directory -Force backups | Out-Null
$stamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd_HH-mm-ss")
$unpooled = (neon connection-string production --project-id sparkling-snow-33626767 | Out-String).Trim()

pg_dump --format=custom --no-owner --no-privileges --file "backups\vault-$stamp.dump" "$unpooled"
```

---

## 3. Restoring into a Fresh Neon Branch

Never restore directly over a live production branch without verifying first on an isolated branch.

1. **Create a fresh Neon branch** (schema-only empty branch or branch from target parent):

   ```bash
   neon branches create --project-id sparkling-snow-33626767 --name restore-test --schema-only
   ```

   *(To create a completely clean branch without copying parent data, create an empty/schema-only branch or run `TRUNCATE` on the seeded tables after migrations — see Step 3.)*

2. **Get the unpooled connection string for the fresh branch**:

   ```bash
   neon connection-string restore-test --project-id sparkling-snow-33626767
   ```

3. **Apply schema / prepare clean target** (if starting from a clean database before `pg_restore`, skip `pg_restore` will recreate objects; if restoring data-only into migrated schema, truncate first or restore custom dump with `--clean --if-exists`):

   ```bash
   pg_restore \
     --clean \
     --if-exists \
     --no-owner \
     --no-privileges \
     --dbname="$RESTORE_BRANCH_UNPOOLED_URL" \
     "backups/vault-YYYY-MM-DD_HH-MM-SS.dump"
   ```

4. **Verify row counts and balances**:
   - Point `DATABASE_URL` and `DIRECT_URL` to the `restore-test` branch locally.
   - Run `npm run dev` or `GET /api/health`, unlock `/login`, and verify account balances on `/accounts` and totals on `/transactions`.
   - Delete or promote the branch once verified (`neon branches delete restore-test --project-id sparkling-snow-33626767`).

---

## 4. Restoring from CSV (`GET /api/transactions/export`)

VAULT provides a second, human-readable recovery path via CSV:

1. **Download CSV** anytime from:
   - The UI: **Transactions** -> **Export CSV** (`/transactions`)
   - The API: `GET /api/transactions/export` (authenticated)
   - Automated backups: `/backups/vault-transactions-<timestamp>.csv`

2. **CSV Columns**:
   `Date`, `Type`, `Account`, `To Account`, `Category`, `Subcategory`, `Amount (INR)`, `Note`, `Place`, `From`, `To`, `Trip`, `Person / Payer`, `Settlement Status`

3. **Procedure to recover into a fresh VAULT database**:
   - On a fresh Neon branch, set both `DATABASE_URL` and `DIRECT_URL` for that target and run `npx prisma migrate deploy`.
   - Run baseline seeds for accounts (`SBI`, `Cash`, `PhonePe Wallet`, `Airtel Account`) and categories (`npx prisma db seed` or `npx tsx prisma/seed.ts`).
   - Note that CSV stores human-readable INR amounts (`Amount (INR)`); convert rupees cleanly to integer `BigInt` paise (`parseRupeesToPaise`) when scripting re-ingestion into `Transaction`, map `Account` / `To Account` / `Category` / `Subcategory` / `Trip` slugs, and restore any `Opening Balance` / `Monthly Reserve` in Settings (`/settings`) and shared split details from the JSON snapshot (`vault-backup-*.json`) if full split allocations are needed.
