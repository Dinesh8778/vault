# VAULT production navigation check

12 December 2026 · [Live VAULT](https://vault-umber-one.vercel.app) · [Final deployment](https://vercel.com/dinesh-kumar4/vault/CnfHeUasfiW6Y7Pu9ZPQEoaafE6v)

## Findings

- The original desktop sidebar and mobile navigation already used Next.js Link. The only ordinary anchor was a CSV download. No window.location redirects, full document reloads, navigation refreshes, client API polling, or infinite retries appeared during the measured route changes.
- The browser received the first bytes of the original desktop route responses in 319–684 ms. The responses took 1,887–4,013 ms to finish despite their small compressed sizes. Vercel logged warm functions in Virginia taking 1,676–3,639 ms on representative page requests. For example, Settlements used 60 ms of CPU over 3,185 ms. The configured pooled Neon endpoint is in Singapore. The largest delay was server-side waiting, consistent with repeated cross-region database round trips. The region and query changes shipped together, so their individual contributions were not measured independently.
- The initial local Prisma round trip took 844 ms and the next two took 72 and 75 ms. No evidence showed a new connection for every request. PostgreSQL statement statistics were unavailable. No particular slow SQL statement was established. No extension, migration or production environment setting was changed.
- Every page rendered a separate shell. Detail links triggered 18 desktop and 19 mobile background requests in the baseline. The final run saw zero detail prefetches and eight framework prefetch requests for primary route loading boundaries per viewport. Each of the 20 measured final clicks produced one route data response, with no client API requests, full page loads, lost shell nodes or horizontal overflow.
- A cold Settings invocation on the intermediate release took 1,164 ms. Separating import history from workbook handling reduced the Settings server trace from 166 ExcelJS files to zero. The final logs included a 553 ms cold Settings invocation. The final warm desktop pass recorded 15–46 ms of function time across all five routes.

## Production measurements

All times are milliseconds. Chromium measured the interval from the navigation click to the first frame with the destination heading or Overview balance controls visible. The mobile test used touch and viewport emulation. Opening the More menu is outside the measurement. Each before and after pair uses one matched dark-theme pass per device, starting on a signed-in Overview and visiting Transactions, Accounts, Settlements, Settings and Overview in that order. These measurements cover in-app navigation after initial load. They do not predict every cold start. RSC refers to the React Server Component response captured by the browser.

### Desktop at 1440 × 900

| Route | Before | After | Skeleton | RSC duration before → after | RSC bytes before → after | Light theme after |
|---|---:|---:|---:|---:|---:|---:|
| Overview | 4067 | 354 | 28 | 4013 → 219 | 4245 → 4181 | 334 |
| Transactions | 2152 | 346 | 25 | 2029 → 219 | 4217 → 3840 | 333 |
| Accounts | 2882 | 336 | 26 | 2734 → 248 | 1855 → 1654 | 345 |
| Settlements | 3443 | 332 | 26 | 3330 → 216 | 2714 → 2370 | 329 |
| Settings | 2049 | 345 | 24 | 1887 → 180 | 3771 → 3390 | 360 |

### Mobile at 390 × 844

| Route | Before | After | Skeleton | RSC duration before → after | RSC bytes before → after | Light theme after |
|---|---:|---:|---:|---:|---:|---:|
| Overview | 3324 | 357 | 34 | 3290 → 205 | 4245 → 4183 | 337 |
| Transactions | 2378 | 397 | 45 | 2218 → 202 | 4215 → 3840 | 354 |
| Accounts | 929 | 372 | 37 | 813 → 162 | 1855 → 1655 | 339 |
| Settlements | 6883 | 360 | 34 | 6770 → 189 | 2714 → 2371 | 334 |
| Settings | 1845 | 389 | 40 | 1690 → 170 | 3839 → 3388 | 344 |

The final verification ran a second pass in light mode on both viewports. All 20 loading states appeared in 24–45 ms. The original page badges also used role=status, so only the final test targeting aria-busy measured skeletons. An earlier test selected a covered theme control, and one repeat desktop run timed out waiting for a frame. A fresh interactive login and the corrected test completed both themes on both viewports. Only completed runs appear in the tables.

## Changes and checks

- Vercel functions now run in Singapore. The Prisma client is reused within each warm process, and the build checks the pooled DATABASE_URL. Accounts and Overview retain the existing balance calculations. Three other main pages now load account options with one query instead of six balance-related reads. Unfiltered ledger tab counts reuse the totals rows. Independent detail lookups run concurrently.
- The shared layout owns the shell, navigation and top bars. Page controls bind to the active page. Forms reuse supplied metadata and update affected lists after mutations. The two remaining router refresh calls are for logout and Quick Add in merge review.
- The production health response reported ok and connected. All five anonymous page requests returned 307 to login. The tested anonymous APIs returned 401. Authenticated route responses carried private, no-cache, no-store, max-age=0, must-revalidate.
- npm run lint, npm run typecheck, npm run test and npm run build passed. Vitest passed 104 tests in 19 files. npm audit reported zero vulnerabilities. Prisma validation passed, seven migrations were up to date, and schema comparison found no differences. The local production build passed login, secure cookie, Quick Add, theme, navigation and logout checks.
- Read-only output hashes for accounts, overview, settlements, advances and transactions matched across the changes. No financial records were edited during verification.
- The deployment used the Vercel CLI from this workspace. The source changes are local and uncommitted. The linked GitHub main branch has not been updated.

## Changed application and test files

All nine protected page files moved into the (vault) route group with their public URLs unchanged. The list uses their new paths.

- `src/app/(vault)/accounts/[id]/page.tsx`
- `src/app/(vault)/accounts/loading.tsx`
- `src/app/(vault)/accounts/page.tsx`
- `src/app/(vault)/layout.tsx`
- `src/app/(vault)/loading.tsx`
- `src/app/(vault)/page.tsx`
- `src/app/(vault)/settings/loading.tsx`
- `src/app/(vault)/settings/merge-review/page.tsx`
- `src/app/(vault)/settings/page.tsx`
- `src/app/(vault)/settlements/[personId]/page.tsx`
- `src/app/(vault)/settlements/loading.tsx`
- `src/app/(vault)/settlements/page.tsx`
- `src/app/(vault)/transactions/[id]/page.tsx`
- `src/app/(vault)/transactions/loading.tsx`
- `src/app/(vault)/transactions/page.tsx`
- `src/app/api/accounts/route.ts`
- `src/app/api/excel/import/history/route.ts`
- `src/components/accounts/AccountDetailClient.tsx`
- `src/components/accounts/AccountsClient.tsx`
- `src/components/auth/LoginForm.tsx`
- `src/components/layout/DesktopSidebar.tsx`
- `src/components/layout/MobileBottomNav.tsx`
- `src/components/layout/MobileTopBar.tsx`
- `src/components/layout/VaultShell.tsx`
- `src/components/layout/VaultSkeleton.tsx`
- `src/components/merge/MergeReviewClient.tsx`
- `src/components/overview/OverviewClient.tsx`
- `src/components/settings/SettingsClient.tsx`
- `src/components/settlements/SettlementFormSheet.tsx`
- `src/components/settlements/SettlementPersonDetailClient.tsx`
- `src/components/settlements/SettlementsClient.tsx`
- `src/components/transactions/TransactionDetailClient.tsx`
- `src/components/transactions/TransactionFormSheet.tsx`
- `src/components/transactions/TransactionsClient.tsx`
- `src/lib/db.ts`
- `src/services/accounts.service.ts`
- `src/services/adjustments.service.ts`
- `src/services/excel-history.service.ts`
- `src/services/excel-import.service.ts`
- `src/services/settlements.service.ts`
- `src/services/transactions.service.ts`
- `tests/navigation-data.test.ts`
- `vercel.json`
