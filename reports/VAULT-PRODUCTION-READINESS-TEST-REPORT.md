# VAULT production readiness test report

**14 December 2026 (IST)**
**Base commit** `4ba8786399d23fc2e20b8d50ea9e22fae643d47c`
**Original local verdict** READY WITH LIMITATIONS

The review covered the current working tree, including pre-existing Settlements and reconciliation modal changes. I inspected project instructions, deployment and backup guides, package scripts, environment validation, Vercel configuration, Prisma models and SQL migrations, route handlers, services, UI and tests. Runtime checks used generated Excel workbooks, in-memory PGlite, and a disposable loopback PostgreSQL database. Chromium drove the locally built app at 1280 and 390 pixels. No production financial records were accessed or modified. No deployment, push or commit occurred.

## Results

| Check | Result |
| --- | --- |
| `npm.cmd run lint` | Pass |
| `npm.cmd run typecheck` | Pass |
| `npm.cmd test -- --maxWorkers=4` | Pass. 126 tests across 24 files. |
| `npm run build` | Pass. Next.js 16.5.1 built in the isolated QA copy with synthetic build credentials. |
| `prisma validate`, `npm run db:migrate:deploy`, `prisma migrate status` | Pass. All seven migrations applied to a fresh disposable database and Prisma reported it up to date. |
| `npm audit --json` | Pass. Zero reported vulnerabilities at the time of the run. |
| `git diff --check` | Pass. Git reported Windows line-ending notices. |
| `npm run backup:db -- --verify-restore` | Pass for JSON snapshot, checksum, migration replay and table row counts. CSV generated and included a settled status. PostgreSQL archive creation was unavailable because the QA runtime lacked `pg_dump`. |
| Chromium against the built app | Pass for the scripted scenarios below. |

The initial test run surfaced mismatched expectations in the newly generated workbooks and a browser teardown timeout during concurrent tool runs. The targeted import and merge rerun passed six tests. The initial root lint walked compiled files in the QA directory. ESLint and TypeScript now exclude that generated directory.

## Feature coverage

- **Authentication:** Chromium and the local API verified anonymous page redirect, anonymous API rejection, owner login, authenticated session, Secure, HttpOnly and SameSite cookie attributes, and logout. Automated tests cover token expiry and rate limiting behavior. Distributed rate limiting and production runtime infrastructure were outside the rehearsal.
- **Ledger and reconciliation:** Local API checks created, edited and deleted an expense, income and transfer, checked both transfer legs, rejected an invalid amount, and confirmed exactly one adjustment was written for four concurrent requests targeting the same balance. Unit coverage includes income and expense reporting and adjustment treatment.
- **Shared expenses and advances:** Local API checks exercised full shared settlement, concurrent FIFO allocation, settlement deletion and reallocation, and advance disbursement and repayment balance effects. Automated suites cover paise rounding, partial repayments, payment method rules, dependent deletion checks and multiple advances. In the rendered Settlements page a fully repaid advance and fully settled shared expense each appeared exactly once, in Completed Settlements, at both widths.
- **Import and export:** Automated tests exercise workbook shape, date and amount validation, mappings, duplicate handling, upload size limits and failed-import rollback. Generated fixtures cover Money Manager idempotency, overlapping expense sources, enrichment without balance drift, and manual review resolution, dismissal and creation.
- **Navigation and accessibility:** Chromium rendered nine authenticated routes at both widths, checked horizontal overflow and exercised month selection, theme toggle, all three Quick Add tabs and Escape. Browser fixture tests exercise multi-digit reconciliation input focus and keyboard traversal. These runs used desktop Chromium with mobile viewport emulation. A physical-device check, full accessibility audit and exhaustive manual loading/error-state review remain open.

## Defects and changes

| Severity | Finding and change | Files |
| --- | --- | --- |
| Critical | Reconciliation previously calculated the delta before the write transaction, allowing simultaneous requests to apply the same correction twice. The balance read and the write now share a serializable transaction. | `src/services/accounts.service.ts`, `src/services/adjustments.service.ts` |
| Critical | Concurrent settlement requests could allocate against the same outstanding share. FIFO allocation now uses serializable isolation. The API translates serialization conflicts to HTTP 409. | `src/services/settlements.service.ts`, `src/lib/api/responses.ts` |
| High | The recovery CSV converted database paise to JavaScript numbers and always omitted shared settlement status. It now formats bigint directly and computes status from the snapshot allocations. | `scripts/backup-db.ts`, `src/services/export.service.ts` |
| High | Import and merge tests depended on private workbooks. The import test could silently bypass its main assertions. Both suites now generate synthetic workbooks and run independently of local financial files. | `tests/import.test.ts`, `tests/merge.test.ts`, `tests/helpers/synthetic-workbooks.ts` |
| Medium | Generated QA copies could enter root lint and typecheck. The configurations now exclude `.e2e-tmp`. | `eslint.config.mjs`, `tsconfig.json` |
| High, conditional release blocker | Migration `0004_phase3_shared_settlements` drops three legacy tables without backfill. Fresh replay passed. A legacy upgrade with populated tables requires a reviewed preservation plan before applying this migration. | Existing migration, unchanged |

## Git hygiene and release limitations

- The targeted scan checked 204 tracked paths for matches to local credential values and common private-key and token markers. It found no matches under those checks. No financial workbook or database dump was tracked in the extension checks. The previous test expectations encoded workbook-derived details, which were replaced in the current tree. Historical Git contents were outside this scan.
- The production browser asset scan searched for synthetic server credentials and found no matches. The local run checked cookie flags and production environment validation. Live Vercel configuration, public edge behavior, production logs and Neon migration status remain unverified.
- `.gitignore` now allows Markdown reports while continuing to ignore report exports and private artifacts. Existing local workbooks, exports and backups were preserved. Generated workbook directories under the OS temporary directory were removed by fixture teardown. No repository artifacts were removed. The ignored `.e2e-tmp/readiness-review/` contains the synthetic QA backup and build, and `.e2e-tmp/qa-postgres/` contains the stopped disposable database.
- Before relying on the production recovery procedure, rehearse a PostgreSQL custom archive dump and restore with `pg_dump` and `pg_restore` against an isolated environment. Before any release that applies pending migrations, verify the target migration history and confirm the legacy settlement tables are empty or covered by a preservation plan. This review used a clean database and did not verify those conditions on the deployment target.

## Reverification of the working tree

Re-ran lint, typecheck, the 126-test suite and git diff --check on the same base commit. All passed. Compared 171 current build inputs with the isolated copy used for the production build. The TypeScript configuration differed in formatting only and parsed to the same settings. The browser, database, restore and audit results above are from the preceding local rehearsal.

## Release-safety follow-up (14 December 2026 IST)

**Revised verdict â€” NOT READY for production release.** The local working tree retains its passing checks. Release approval is blocked by unverified production migration history and the missing PostgreSQL archive restore rehearsal.

### Migration 0004 impact

Migration `0001_init` introduced the three legacy tables. `SharedExpense` links one-to-one to a ledger transaction. `SharedParticipant` links a person to that expense. `SettlementPayment` links the expense, participant and receiving account. Migration `0002_phase1_ledger` added the transaction's optional external payer reference with `ON DELETE SET NULL`. Migration `0003_phase2_import` added import tracking and did not move legacy settlement records. Migration `0004_phase3_shared_settlements` drops the legacy tables in dependency order:

| Dropped table | Data lost if populated |
| --- | --- |
| `SettlementPayment` | All payment IDs, expense and participant links, receiving account links, payment amounts, receipt times, notes and creation times. |
| `SharedParticipant` | All participant IDs, expense/person links, assigned and received amounts, statuses and timestamps. |
| `SharedExpense` | All shared expense IDs, links to ledger transactions, total paid, personal and other shares, received and remaining amounts, statuses and timestamps. |

The three tables' indexes and constraints are dropped with them. The SQL creates the `SettlementDirection` enum and adds `Person.isActive` with a default of true for existing and new people plus an index on active status and name. For `Transaction` it makes `accountId` nullable, adds nullable `mySharePaise` with no backfill, replaces the payer index with `(paidByPersonId, isDeleted)`, and recreates the payer foreign key with `ON DELETE RESTRICT` and `ON UPDATE CASCADE`. It creates empty `TransactionShare`, `Settlement` and `SettlementAllocation` tables with indexes and foreign keys. No existing person, account or ledger transaction row is deleted by this SQL.

The current schema represents obligations by transaction and person in `TransactionShare`, payments by direction, person and account in `Settlement`, and amounts applied to each share in `SettlementAllocation`. Migration 0004 contains no copy or conversion into those tables. Applying it to populated legacy tables would remove the stored breakdown, repayment history and pending-balance evidence while leaving the underlying ledger rows. Current settlement and account calculations could therefore omit obligations and payments recorded only in the legacy tables. The subsequent merge, MVP and advance migrations contain no backfill from the dropped tables. Existing migration files were left intact.

### Production target

**0004 status and all three legacy counts are unknown.** The local Vercel link identifies a project, but the checkout supplies only `.env.example` and `.env.local`. The shell did not supply a production-scoped database connection, and the local configuration does not establish that its endpoint is the one used by the linked Vercel project's Production environment. No connection was attempted. Absence of a verified count must not be read as zero.

To clear this gate, verify the exact project and Production environment binding to the Neon branch, database and schema. Supply a verified direct read-only connection securely. In a read-only transaction, check whether `_prisma_migrations` exists. Classify 0004 using its migration name, completion and rollback flags and checksum, treating failed or unresolved attempts as a release blocker. Check existence and count rows only for present `SettlementPayment`, `SharedParticipant` and `SharedExpense` tables in the confirmed Prisma schema. If 0004 is pending with legacy rows, preserve and reconcile them under a reviewed migration plan before any deployment.

### PostgreSQL custom archive

**Blocked locally.** Neither `pg_dump` nor `pg_restore` resolved on PATH or in the existing isolated QA tool directory. The usual Windows PostgreSQL install directories were checked. The prior JSON/PGlite restore passed, and this follow-up did not run a custom archive restore. No tools were installed.

Install PostgreSQL client tools at a major version at least as new as the disposable server (read its cluster's `PG_VERSION`), including `psql` and `createdb`. Ensure the binaries are on PATH. Start a disposable loopback PostgreSQL server and use the already migrated, synthetic QA database as the source. In a fresh shell set `PGHOST`, `PGPORT` and `PGUSER` for that disposable cluster only, with authentication supplied via a local PostgreSQL password file. Use new names for the archive and destination database. Example PowerShell commands for the existing QA source name:

```powershell
$env:PGHOST = '127.0.0.1'
$env:PGPORT = '55483'
$env:PGUSER = 'qa'
$source = 'vaultqa'
$destination = 'vaultqa_archive_rehearsal'
$archive = '.e2e-tmp/vaultqa-archive-rehearsal.dump'

pg_dump --format=custom --no-owner --no-privileges --file=$archive --dbname=$source
if ($LASTEXITCODE) { throw 'Synthetic dump failed' }
createdb --template=template0 $destination
if ($LASTEXITCODE) { throw 'Disposable destination could not be created' }
pg_restore --exit-on-error --single-transaction --no-owner --no-privileges --dbname=$destination $archive
if ($LASTEXITCODE) { throw 'Synthetic restore failed' }
```

On both databases, compare schema-only dumps with `pg_dump --schema-only --no-owner --no-privileges` after normalizing any generated restriction markers. With `psql -X -v ON_ERROR_STOP=1`, compare sorted migration names, checksums and completion/rollback flags from `public."_prisma_migrations"`. In each database run the following in psql to compare exact counts across the application tables without reading record contents into the report:

```sql
SELECT format('SELECT %L AS table_name, count(*) AS rows FROM %I.%I;',
              tablename, schemaname, tablename)
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename
\gexec
```

This was a documentation-only follow-up. The earlier lint, typecheck, test and build results remain recorded above. Re-ran `git diff --check` and also checked the untracked report for whitespace errors. No production queries, mutations, migration commands, deployment, push or commit occurred. No files were removed.

### Production verification with authenticated Vercel access

The authenticated Vercel CLI listed both database keys for the linked project's Production environment. A successful Production pull returned both keys, but neither returned value parsed as a URL. The CLI output and variable values were withheld, and temporary copies were removed. This confirms that the keys exist while leaving the endpoint identity and pooling mode undetermined. The verification did not substitute local credentials or use a different Neon database.

No Production database connection was made. Applied and pending migration names, the status of `0004_phase3_shared_settlements`, and presence and counts for `SettlementPayment`, `SharedParticipant` and `SharedExpense` remain unknown. To clear the gate, provide usable Production-scoped connection values through a secure local mechanism or grant access to the verified Neon branch using a read-only role and independently confirm the Vercel pooled/direct endpoint pairing. Keep any populated legacy records under the preservation plan above if 0004 is pending.

PostgreSQL client discovery was repeated. `pg_dump` and `pg_restore` still did not resolve on PATH. No custom archive was created or restored. The setup and rehearsal commands above apply to the disposable synthetic cluster. The earlier JSON restore remains a local result.

**Release verdict remains NOT READY.** Production migration verification and the synthetic custom archive restore are still open. This follow-up changed only the report. `git diff --check` passed. No production writes, migration commands, deployment, commit or push occurred.

### Local PostgreSQL custom archive rehearsal

**PASS.** Located PostgreSQL 19's `pg_dump.exe` and `pg_restore.exe` under `C:\Program Files\PostgreSQL\19\bin`. Ran `node .e2e-tmp/qa-postgres/archive-rehearsal.mjs` from the repository root. It initialized a fresh PostgreSQL cluster bound to loopback on an automatically selected port, used a random in-memory password, and verified the database name, cluster data directory and loopback address before each database operation. The initial attempt stopped before creating either test database because PostgreSQL rendered the address with a `/32` suffix. The successful run used PostgreSQL's `host(inet_server_addr())` to compare the address.

The runner created `vault_src_cbd1983496d1` and `vault_dst_cbd1983496d1` from `template0`, applied all seven repository migration SQL files to the source through the local client, and inserted linked synthetic ledger, share and settlement records. It ran these commands with connection arguments `-h 127.0.0.1 -p <isolated-port> -U archive_qa` and the isolated password in the child environment:

```text
pg_dump --format=custom --no-owner --no-privileges --file .e2e-tmp/archive-cbd1983496d1/vault-synthetic.dump -d vault_src_cbd1983496d1
pg_restore --exit-on-error --single-transaction --no-owner --no-privileges .e2e-tmp/archive-cbd1983496d1/vault-synthetic.dump -d vault_dst_cbd1983496d1
pg_dump --schema-only --no-owner --no-privileges -d vault_src_cbd1983496d1
pg_dump --schema-only --no-owner --no-privileges -d vault_dst_cbd1983496d1
```

The schema-only dumps matched after removing PostgreSQL's per-run restriction markers. The runner compared exact `COUNT(*)` values for all 15 public tables. Both databases had one each of Account, Person, Transaction, TransactionShare, Settlement, SettlementAllocation and VaultSettings, ten TripEvent rows, and zero rows in the other seven tables. This rehearsal applied migration SQL directly, so it did not exercise restoration of Prisma's `_prisma_migrations` metadata.

The runner dropped only its two disposable databases, confirmed both were absent from the isolated cluster, and terminated the isolated server. Both rehearsal server PIDs were confirmed inactive. Their stale PID files were left in place. The synthetic archive and ignored QA artifacts were retained. No Neon or Vercel connection was made. `git diff --check` passed after the report update.

**Release verdict remains NOT READY.** The local custom archive gate is complete. The Production endpoint pairing, migration history and legacy-table presence and counts still require verified read-only access before release.
