# VAULT native API · Phase 1

## API origin and transport

The web client uses relative `/api/…` URLs, so the API origin is the origin serving the VAULT web app. The local Vercel link identifies the project as `vault`. It does not record the canonical public hostname. Confirm the hostname from the released web app before distributing a native build. Examples use `https://vault.example.test`.

Use HTTPS and send the native access token as `Authorization: Bearer <token>`. Send JSON bodies with `Content-Type: application/json`. Native iOS and Android calls need no browser CORS policy. This phase adds no cross-origin browser access. Cookie handling varies by React Native platform and version, including redirect behavior. The native contract uses explicit bearer credentials. [React Native networking](https://reactnative.dev/docs/network)

## Browser authentication

`POST /api/auth/login` accepts the owner passphrase and checks it against the server's bcrypt `VAULT_PASSWORD_HASH`. Omitting `clientType` selects `"web"`. On success the server sets the host-only `vault_session` cookie with `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` in production. The signed owner session and cookie expire after `VAULT_SESSION_TTL_SECONDS` (default seven days). The web logout endpoint expires the cookie. A copied signed legacy token remains valid until its signed expiry or a signing-secret change. Existing signed bearer validation is retained for backward compatibility. New native clients receive the database-backed credentials below.

## Native authentication

| Method and path | Authentication | Success |
| --- | --- | --- |
| `POST /api/auth/login` | JSON `{"clientType":"mobile","passphrase":"example-passphrase"}` | `200` with tokens and expiry timestamps |
| `GET /api/auth/session` | Access bearer | `200` with owner and access-session timestamps |
| `POST /api/auth/mobile/refresh` | JSON `{"refreshToken":"<current refresh token>"}` | `200` with the replacement access and refresh tokens |
| `POST /api/auth/mobile/logout` | JSON `{"refreshToken":"<current refresh token>"}` | `200 {"authenticated":false}`, including a repeated logout. Works after access expiry. |
| `POST /api/auth/logout` | Valid access bearer | `200 {"authenticated":false}` and revokes that mobile session |

### Example login or refresh response

```json
{
  "authenticated": true,
  "owner": { "name": "Example Owner", "initials": "EO" },
  "token": "<opaque access token>",
  "refreshToken": "<opaque refresh token>",
  "expiresAt": "2030-02-01T08:10:00.000Z",
  "refreshExpiresAt": "2030-03-03T08:00:00.000Z"
}
```

### Example session response

```json
{
  "authenticated": true,
  "source": "bearer",
  "owner": { "name": "Example Owner", "initials": "EO" },
  "issuedAt": "2030-02-01T08:00:00.000Z",
  "expiresAt": "2030-02-01T08:10:00.000Z"
}
```

- Access tokens expire after at most 10 minutes. The refresh deadline is 30 days from login and never extends. The server checks access against the current session row on each private API request.
- Login and refresh each issue two independently random 256-bit credentials. PostgreSQL stores only SHA-256 hashes. Refresh atomically replaces both hashes. After rotation the old access and refresh values fail. Mobile logout removes the session row and revokes both current tokens.
- Refresh only once at a time and serialize it with logout. Replace the stored refresh token before continuing with the new access token. If a refresh succeeds server-side but its response is lost, the old refresh token fails and the user must unlock again. Use the latest refresh token for logout. If the logout request fails to reach the server, local token removal alone leaves the server session active until expiry.
- Keep the access token in memory and store the refresh token in platform-backed secure storage, such as Expo SecureStore. Keep tokens and the passphrase out of logs, analytics, URLs, and the app bundle. [Expo SecureStore](https://docs.expo.dev/versions/latest/sdk/securestore/)
- Mobile rate limits are shared across server instances and all callers for each operation. The login bucket uses `VAULT_LOGIN_RATE_LIMIT_MAX` (default 5) per `VAULT_LOGIN_RATE_LIMIT_WINDOW_SECONDS` (default 900). The refresh bucket allows 30 attempts per 60 seconds. Both count requests with valid input shape, regardless of credential validity. A busy or abusive caller can exhaust the shared bucket until it resets. Browser login retains its existing per-client, per-process failed-attempt limit.

## Financial endpoints

All entries below require the access bearer. Amounts in responses are integer paise. Write one of `amountRupees` as a decimal string or `amountPaise` as a safe JSON integer. Dates in examples are synthetic. Responses serialize dates as ISO timestamps.

| Method and path | Request | Response |
| --- | --- | --- |
| `GET /api/overview?month=2030-02` | Optional `month=YYYY-MM`. Omit for the server's current month. | `200` with `month`, `totalAvailableBalancePaise`, `safeToSpend`, `monthSummary`, `moneyToCollect`, `dailySpendSeries`, `accounts`, and `recentTransactions` |
| `GET /api/transactions` | Optional `month`, `type`, `accountId`, `categoryId`, `limit` (1–200, default 25), and `cursor` from the previous `nextCursor` | `200` with `transactions`, `totals`, `typeCounts`, and `nextCursor` (null at end) |
| `GET /api/transactions/{id}` | Transaction ID | `200 {"transaction":{…}}` |
| `POST /api/transactions` | `type`, `occurredAt`, amount and required account/category or destination fields | `201 {"transaction":{…}}` |
| `GET /api/accounts` | Optional `includeInactive=true` and `view=options` for selectors | `200` with `accounts`, `totalAvailableBalancePaise`, and `meta.unit="paise"`. Options view returns only `accounts` with lighter records. |
| `GET /api/categories` | Optional `kind=EXPENSE` or `kind=INCOME`, and `includeInactive=true` | `200 {"categories":[…]}`. Parents include nested `subcategories`. |
| `GET /api/people` | Optional `includeInactive=true` | `200 {"people":[…]}` with IDs and names for split and settlement selectors |
| `GET /api/settlements` | No query required | `200` with `totalToCollectPaise`, `totalYouOwePaise`, `netReceivablePaise`, `pendingCount`, `owedToMe`, `youOwe`, `shares`, and `recentSettlements` |
| `GET /api/settlements/people/{personId}` | Person ID | `200` with `person`, per-person totals, `shares`, `settlements`, `advances`, and `advanceRepayments` |
| `POST /api/settlements` | Person, account, direction `RECEIVED` or `PAID`, amount, date, and `paymentMethod` of `CASH` or `UPI` | `201` with `settlement` and `remainingPendingPaise` |
| `GET /api/advances` | No query required | `200` with `totalAdvancesOwedPaise`, `pendingPeopleCount`, `advancesByPerson`, `advances`, and `recentRepayments` |
| `POST /api/advances` | Person, account, amount, date, and optional note | `201 {"advance":{…}}` |
| `POST /api/advances/repayments` | Person, receiving account, amount, date, `paymentMethod` of `CASH` or `UPI`, and optional `allowOverpayment` (default false) | `201` with `repayment` and `remainingPendingPaise` |

For transaction creation, use `EXPENSE`, `INCOME`, or `TRANSFER`. Expense and Income use the matching `categoryId` and optional `subcategoryId`. Transfer uses `accountId` and `toAccountId`. Use category, person, and account IDs from the API. These example IDs stand in for returned IDs.

```json
{
  "type": "EXPENSE",
  "occurredAt": "2030-02-01",
  "accountId": "account-example",
  "categoryId": "category-example",
  "amountRupees": "120.00",
  "isShared": true,
  "includeSelf": true,
  "splitMode": "EQUAL",
  "participantIds": ["person-example"]
}
```

### Example create and detail response excerpt

```json
{
  "transaction": {
    "id": "transaction-example",
    "type": "EXPENSE",
    "occurredAt": "2030-02-01T12:00:00.000Z",
    "amountPaise": 12000,
    "isShared": true,
    "mySharePaise": 6000,
    "othersSharePaise": 6000
  }
}
```

Shared splits belong in Expense → “I paid.” For “I paid for someone else,” keep `isShared: true` and set `includeSelf: false`. That makes the owner's share zero. A custom split uses `splitMode: "CUSTOM"` and `shares: [{ "personId": "person-example", "amountRupees": "60.00" }]`, with any owner share set separately. The parts must balance the full amount. `paidByPersonId` is reserved for when someone else paid and the account field is empty. Laundry uses the normal transaction and settlement flows.

### Example settlement and advance write bodies

```json
{"personId":"person-example","direction":"RECEIVED","accountId":"cash-example","paymentMethod":"CASH","amountRupees":"60.00","occurredAt":"2030-02-02"}
```

```json
{"personId":"person-example","accountId":"bank-example","amountRupees":"200.00","occurredAt":"2030-02-03"}
```

```json
{"personId":"person-example","accountId":"bank-example","paymentMethod":"UPI","amountRupees":"100.00","occurredAt":"2030-02-04"}
```

Lending uses the advance endpoint. Money received toward that advance uses the repayment endpoint. Use the existing settlement and repayment routes to apply cash/UPI account rules and FIFO allocation. The ledger handles account balances separately from expense and income totals.

## Errors and retries

Errors use an `error` object with `code`, `message`, and optional `details`.

```json
{"error":{"code":"UNAUTHORIZED","message":"Authentication required."}}
```

| Status | Handling |
| --- | --- |
| `400` | `INVALID_JSON`, `VALIDATION_ERROR`, or a route-specific input error. Form errors may include field details. |
| `401` | Missing, expired, invalid, or revoked credentials, or an incorrect passphrase. Try one refresh for a rejected access token. A rejected refresh requires unlock. |
| `404` | Referenced resource was unavailable. |
| `409` / `422` | Write conflict or business-rule validation. Read current balances or show the error before trying the write again. |
| `429` | `RATE_LIMITED`. Wait the number of seconds in `Retry-After`. |
| `500` | Authentication configuration, database, or other server error. Responses omit server internals. |

`POST /api/transactions` accepts optional `clientRequestId`, a client-generated UUID.
Migration `0009_transaction_idempotency` adds a nullable unique UUID column. Omit it
for legacy clients. A repeated UUID returns the original transaction (also if it
has since been edited or soft-deleted), even if the retry body differs; first write
wins. Concurrent duplicate inserts recover the winning row after rollback. The
response remains `201 {transaction: ...}` for both new writes and replays. Keep the
same UUID and unchanged body across uncertain retries; start a new UUID only for a
new entry. There is no TTL for these keys. Other financial writes still have no
idempotency key. Reconcile before retrying them after an uncertain response.

Expense/income category is now optional for Quick Add. A supplied category still
must match type and hierarchy; subcategory requires its parent. Transfers cannot
have either. Amount, account, date and transfer destination requirements remain.
The existing transaction list response includes cursor, source/destination account
names, category/subcategory names, type, integer amountPaise, note, place and
occurredAt; no list response fields were added for Phase 4.

Phase 4 migration deployment is dev-only. Migration 0009 was created locally; no
database migration was applied during implementation. Confirm the dev target
before applying 0008/0009 there. Never apply production migrations for this phase.

## Server configuration and release

The server requires `DATABASE_URL`, `DIRECT_URL`, `VAULT_PASSWORD_HASH`, and `VAULT_SESSION_SECRET`. It uses `VAULT_OWNER_NAME` and `VAULT_OWNER_INITIALS` for display. Mobile sessions add no environment keys for production. A future client needs only the confirmed public HTTPS origin as build configuration. All database URLs, password hashes, and signing secrets stay on the server.

Apply `prisma/migrations/0008_mobile_sessions` on a disposable local database and regenerate Prisma Client before running mobile endpoints locally. The migration creates only `MobileSession` and `MobileAuthRateLimit`. Test with a fresh PostgreSQL database named `vault_mobile_test` on `127.0.0.1`. Point both Prisma URLs at it for migration and set `VAULT_MOBILE_TEST_DATABASE_URL` to that loopback URL when running the tests. The DB-backed auth tests clear the two auth tables between cases. With the test variable unset, Vitest skips those DB-backed cases and still tests cookie compatibility and input validation.

Production migration is a later release step and must precede serving the new native auth routes. During owner credential rotation or database recovery, clear mobile session rows before client traffic resumes if existing access must end. Web secret rotation only invalidates the signed legacy sessions.
