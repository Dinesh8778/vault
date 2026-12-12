# VAULT production checklist

Use the Next.js preset at the repository root, Node.js 24.x, `npm ci` with development dependencies, and `npm run build`. Clear any Vercel build override that applies migrations. The build validates configuration, generates Prisma Client and builds Next.js. It does not migrate, seed or import data. Disable automatic production promotion until the release checks below have passed.

## Vercel Production environment

Set the following keys in **Project Settings > Environment Variables > Production**. Store credentials as sensitive values. Keep Preview and Development on separate Neon branches with independent credentials and session secrets. Never prefix credentials with `NEXT_PUBLIC_`.

| Key | Requirement |
| --- | --- |
| `DATABASE_URL` | Required. Use the Neon PostgreSQL pooled runtime URL with a `-pooler` hostname and TLS. |
| `DIRECT_URL` | Required for the build check and Prisma CLI. Use the direct TLS URL for the same endpoint, port, database and schema. Do not use the pooled address. The Neon integration may call the direct value `DATABASE_URL_UNPOOLED`. Map it to `DIRECT_URL` explicitly. |
| `VAULT_PASSWORD_HASH` | Required. Store the owner's bcrypt hash, never the passphrase. Use cost 12 when generating a new hash. Paste the raw hash in Vercel without quotes. Escape every dollar sign as `\$` in local Next.js dotenv files. |
| `VAULT_SESSION_SECRET` | Required. Generate at least 32 random bytes with a secure generator and store the hex or base64 string. The minimum accepted length is 32 characters. Changing this value invalidates existing sessions. |
| `VERCEL_SUPPORT_LARGE_REQUEST_BODY` | Set to `1` in Vercel Production to preserve uploads up to 10 MiB. Also verify the platform requirements below. |
| `VAULT_OWNER_NAME`, `VAULT_OWNER_INITIALS` | Optional. Defaults are Dinesh and DK. Initials must be 1 to 4 characters. These fields are visible on the login page. |
| `VAULT_SESSION_TTL_SECONDS` | Optional positive integer. Defaults to 604800 seconds. |
| `VAULT_LOGIN_RATE_LIMIT_MAX`, `VAULT_LOGIN_RATE_LIMIT_WINDOW_SECONDS` | Optional positive integers. Defaults are 5 failed attempts per IP in 900 seconds. |

No email, application URL, external file storage, Neon CLI metadata or external rate-limit credentials are used by the app. File processing uses ExcelJS. The scheduled GitHub backup uses separate repository secrets. See [backup and recovery](BACKUP.md).

- [ ] Confirm Fluid compute and Performance memory (4 GB, Pro or Enterprise) before enabling the [large request body beta](https://vercel.com/docs/functions/limitations#request-body-size). The default 4.5 MB limit cannot carry a 10 MiB workbook. The opt-in enables 20 MiB. Next.js buffers up to 16 MiB for multipart and base64 overhead. Test a near-limit synthetic workbook using **Inspect** in an isolated preview.
- [ ] Consider a shared login rate limit for `POST /api/auth/login` in Vercel Firewall or at the trusted proxy. VAULT's failed-attempt counters are in memory per running instance and reset on restart. An upstream request limit also counts successful requests.
- [ ] Confirm the Vercel project, team, production branch, environment scope and current build settings. Check that the linked project points to this private repository. Keep all local reports, screenshots and exports out of uploads.

## Release checks

Run in a trusted shell with the target environment supplied securely. `npm run check:env` reads variables like Next.js, including `.env.local`. Prisma 6 CLI reads the shell or `.env`. When using only `.env.local`, load just the connection settings into a fresh PowerShell session for Prisma first.

```powershell
foreach ($line in Get-Content -LiteralPath .env.local) {
  if ($line -match '^(DATABASE_URL|DIRECT_URL)=(.+)$') {
    [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2].Trim('"').Trim("'"), 'Process')
  }
}
```

- [ ] Review Git status, staged files and ignored private files. Confirm the intended branch and endpoint pair before contacting Neon. Keep credentials out of shell history and release logs.
- [ ] Stop on any nonzero exit code. Check the production settings separately from the local build. A local pass cannot establish what is configured remotely.

```sh
npm ci
npm run check:env
npx prisma validate
npx prisma generate
npx prisma migrate status
npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code
npm run lint
npm run typecheck
npm test
npm audit
npm run build
```

- [ ] Require clean migration history and an empty schema diff. If changes are pending, stop the release, review the SQL, verify a backup and rehearse on an isolated branch. Apply only separately approved migrations with `npx prisma migrate deploy` through `DIRECT_URL` and repeat all checks. Never reset or seed production.
- [ ] Run the built app locally with `npm start`. Verify protected page redirects, anonymous API rejection, owner login, session, secure cookie flags and logout. Check that static client assets contain no database or authentication credentials.
- [ ] Release the verified revision only after the above checks pass. Confirm `/api/health` returns HTTP 200 **and** the JSON fields `status = ok` and `database = connected`. A degraded response can also return HTTP 200. Verify authenticated navigation without creating or editing financial records.
- [ ] If a smoke check fails, stop rollout and restore the previous compatible Vercel deployment. A code rollback does not revert database changes.
