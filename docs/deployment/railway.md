# Railway staging deployment

Status: prepared locally, not deployed. Target project: `cadna-mart-staging`.
The reported online MySQL service, empty tables and persistent volume have not
been inspected remotely. No Railway or Truehost database was accessed.

## Runtime and architecture audit

The API separates Express creation (`src/app.ts`) from startup (`src/server.ts`).
Feature modules, zod validation, role/ownership checks, integer-kobo accounting,
OpenAPI contracts and M0–M10 remain unchanged. Prisma has one shared client per
process. Startup connects before listening; SIGTERM drains HTTP and disconnects
Prisma with a ten-second deadline. The server binds `0.0.0.0` on validated `PORT`.

Node is constrained to `>=22.12.0 <23`, consistent with `.nvmrc` and CI's Node 22.
Local validation uses Node 22.15.0. Prisma CLI and client are both locked to 6.19.3;
TypeScript is strict. Prisma 6 supports Node 22.11+, and project tooling needs
22.12+. See [Prisma compatibility](https://www.prisma.io/docs/orm/more/upgrade-guides/upgrading-versions/upgrading-to-prisma-6).

Ten committed migrations use the MySQL connector, utf8mb4 and portable MySQL/MariaDB
DDL, including CHECK constraints. Verify the Railway MySQL version enforces CHECK
constraints (MySQL 8.0.16+); local MariaDB validation alone is not a MySQL runtime
certification. No migration edits or new migrations are needed for hosting. Generation uses
`native` binaries on the build platform: build on Railway Linux, never copy macOS
`node_modules` or a Truehost-generated Prisma engine into the deployment.

The Truehost `tokio-runtime-worker: timer has gone away` panic is not enough to
identify the cause. Node/engine versions, OS libraries, process termination and
resource pressure would need logs from that deployment. Matching locked Prisma
versions, native generation and a persistent Node process avoid common deployment
mismatches but are not a proven fix for that panic. No Passenger, cPanel, PM2,
Truehost hostnames or platform-specific startup configuration was found in tracked
application/deployment files. Keep old service variables, engine overrides and
local `.env` files out of Railway; do not change the Truehost database.

## Railway service settings (apply only after deployment authorization)

Use the repository root and Railpack builder. Keep automatic deployment disabled
until the branch has been reviewed and deployment explicitly approved. This work
is on `feature/railway-deployment`, based on the checked-out M10 branch; review its
comparison with the intended PR base so existing M10 commits are not overlooked.
GitHub commit and branch push are authorized for this preparation. Merge, pull
request creation and Railway deployment require separate authorization.

| Setting                                        | Exact value                   |
| ---------------------------------------------- | ----------------------------- |
| Install override (`RAILPACK_NODE_NPM_INSTALL`) | `npm ci --include=dev`        |
| Build command                                  | `npm run build`               |
| Start command                                  | `node dist/server.js`         |
| Pre-deploy command, API service only           | `npm run db:deploy`           |
| Healthcheck path                               | `/api/v1/health`              |
| Healthcheck startup timeout                    | 120 seconds                   |
| Replicas                                       | 1                             |
| Restart policy                                 | On failure, maximum 3 retries |
| Shutdown/draining allowance                    | At least 15 seconds           |

Build already runs `prisma generate`, TypeScript compilation and alias rewriting.
Start runs compiled Node directly so it receives process signals. The equivalent
local start command is `npm start`. Keep dev dependencies available in the image:
the existing Prisma CLI is a dev dependency required by the pre-deploy migration.
Set `RAILPACK_PRUNE_DEPS=false`; do not use `npm prune --omit=dev`.
No new dependencies or platform framework are required.

Use dashboard settings rather than introducing legacy `railway.json`: current
[Railway config documentation](https://docs.railway.com/config-as-code/reference)
marks that format deprecated. See [Railpack Node configuration](https://railpack.com/languages/node/)
for install overrides and runtime selection.

Pre-deploy runs `prisma migrate deploy` against the Railway database using runtime
variables/private networking, never during image build. It applies existing SQL
without resets or a shadow database; a failure must block release. Confirm the
target is the intended empty Railway database before the first authorized run.
Do not run `migrate dev`, `migrate reset` or `db push` there. Do not baseline an empty
database. No automatic seed is configured. If catalogue/store defaults are needed,
review `prisma/seed.ts` and run `npm run db:seed` once as a separately authorized
initialization. Create an administrator with `npm run admin:create` using secure
stdin, as described in README; there are no seeded credentials.
See [pre-deploy behavior](https://docs.railway.com/deployments/pre-deploy-command).

## Environment variables

Set these in Railway's variable store; never paste actual values into Git, logs,
Postman exports or this document. `.env.example` retains local development defaults.

| Variable                                       | Purpose and staging setting                                                                                                                        |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                     | Required operational setting: `production`, even for staging; enables secure cookies, HTTPS URL checks and SMTP requirement.                       |
| `PORT`                                         | Supplied by Railway; application listens on it. Local default 3000.                                                                                |
| `DATABASE_URL`                                 | Required private MySQL connection, referenced from the existing database service; include pool limits below.                                       |
| `AUTH_ENCRYPTION_KEY`                          | Required stable secret: 64 hexadecimal characters (32 random bytes); encrypts MFA and queued mail. Back up securely; do not rotate casually.       |
| `CORS_ORIGINS`                                 | Required comma-separated exact HTTPS frontend/admin/seller origins, no paths or trailing slash.                                                    |
| `APP_URL`, `ADMIN_APP_URL`, `SELLER_APP_URL`   | Set all three to real HTTPS frontend URLs; used for recovery links. Local defaults fail production validation.                                     |
| `MAIL_TRANSPORT`                               | Must be `smtp` in production.                                                                                                                      |
| `MAIL_FROM`                                    | Set a sender accepted by the SMTP provider.                                                                                                        |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`        | SMTP endpoint, port (default 587), TLS mode (`false` for STARTTLS/587, `true` for implicit TLS/465). Host required for SMTP.                       |
| `SMTP_USER`, `SMTP_PASSWORD`                   | Provider credentials; set both together when authentication is required.                                                                           |
| `TRUST_PROXY_HOPS`                             | Default 0 locally; use 1 only after verifying one trusted ingress hop and no shorter/direct public route. Never trust arbitrary forwarded headers. |
| `LOG_LEVEL`                                    | Optional; `info` recommended. No body/token/secret logging.                                                                                        |
| `JSON_BODY_LIMIT`                              | Optional; default `100kb`.                                                                                                                         |
| `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX`       | Optional; default 60000 and 100, per process/IP.                                                                                                   |
| `ORDER_PAYMENT_WINDOW_MINUTES`                 | Optional; default 30, accepted range 5–1440.                                                                                                       |
| `PAYSTACK_SECRET_KEY`, `PAYSTACK_CALLBACK_URL` | Optional as a pair; use test-mode key and HTTPS frontend return URL for staging. Without them provider operations return 503.                      |
| `PAYSTACK_WEBHOOK_SECRET`                      | Optional timestamped signing secret; requires API key. Configure only if provider uses matching modern signatures.                                 |
| `RAILPACK_NODE_VERSION`                        | Set `22` to select Node 22 explicitly.                                                                                                             |
| `RAILPACK_NODE_NPM_INSTALL`                    | Set `npm ci --include=dev` for locked build/migration tools.                                                                                       |
| `RAILPACK_PRUNE_DEPS`                          | Set `false` to retain Prisma CLI for migrations.                                                                                                   |
| `HUSKY`                                        | Set `0` in Railway builds to skip local Git hooks.                                                                                                 |
| `DATABASE_URL_TEST`                            | Local/CI disposable tests only; never configure on deployed services.                                                                              |

Assuming the database service is named `MySQL` and exposes `MYSQL_URL`, API value:

```text
${{MySQL.MYSQL_URL}}?connection_limit=3&pool_timeout=10&connect_timeout=10
```

Select the actual variable through Railway's reference picker; service names are
case-sensitive. Use its private URL, not a copied Truehost URL or a public proxy
URL. If the source already has query parameters, append with `&` and retain TLS
options. Percent-encode credentials when constructing URLs manually. The schema
already reads `env("DATABASE_URL")`; no application URL rewrite is necessary.

Start with three API connections and one per worker using each service's URL
`connection_limit`. This is a conservative trial starting point, not a load-tested
capacity claim. Pools are per process: API + two workers total at most five steady
connections, plus migrations/admin tasks and overlapping deployments. Keep bounded
ten-second pool/connect waits; watch memory, connection counts, 429s and pool
errors before increasing limits. See [Prisma MySQL connection options](https://www.prisma.io/docs/orm/v6/overview/databases/mysql).

## Workers, ingress and trial limitations

Run two additional services from the same build/variables after approval:

- Mail: `node dist/modules/auth/mail-worker.js`.
- Order expiry/payment/refund reconciliation: `node dist/modules/orders/orders.worker.js`.

Use one replica each, no public domain, no HTTP healthcheck and no migration command
on workers. Without these processes, password reset mail and order/refund
reconciliation do not run automatically. Monitor logs and queued jobs; HTTP health
does not establish worker or SMTP/Paystack health. MySQL volume remains on MySQL;
the API does not need that volume. Seller image data is stored in the database.

The $5 credit is a finite budget for database, volume, API and workers; duration
cannot be promised. Inspect actual usage and current account limits in Railway.
Verify outbound SMTP is permitted for this account/provider before relying on
password recovery. Do not silently omit workers to fit the trial budget.

Public HTTPS should reach the configured `PORT`. Verify proxy header behavior
before setting `TRUST_PROXY_HOPS=1`: ingress must append/replace the client address
and all public paths must have the same trusted hop count. The tests verify rate
limit isolation and that a spoofed leftmost address cannot bypass a one-hop limit.
One replica preserves the existing in-memory limiter; horizontal scaling requires
a separate shared-store design.

Existing cookies use `SameSite=Lax` and are secure in production. For browser
sessions, use an API custom domain under the same registrable domain as frontend
apps, with exact CORS origins and credentials included. An unrelated Railway domain
may pass Postman checks while browser cross-site cookies fail. Cookie contracts
were intentionally preserved; no frontend/dashboard changes were made.

## Health and Postman smoke checks

`GET /api/v1/health` is the existing public application/database readiness endpoint.
It executes `SELECT 1`: 200 returns
`{"status":"ok","version":"0.1.0","database":"connected"}`; database failure returns
503 with `status=degraded` and `database=disconnected`, without internal errors.
It is rate limited like other API routes; keep external monitoring low frequency.
Railway's [healthcheck](https://docs.railway.com/deployments/healthchecks) gates
release and is not continuous monitoring. No separate liveness endpoint is needed
for the requested initial deployment. `SELECT 1` does not verify tables; migration
success and catalogue smoke tests establish schema readiness.

Import `docs/postman/M2.postman_collection.json` and set `baseUrl` to
`https://<approved-api-domain>/api/v1`. These initial requests are read-only:

| Method | Postman URL                          | Expected                                   |
| ------ | ------------------------------------ | ------------------------------------------ |
| GET    | `{{baseUrl}}/health`                 | 200, `status=ok`, `database=connected`     |
| GET    | `{{baseUrl}}/categories`             | 200; empty list is valid on a new database |
| GET    | `{{baseUrl}}/products`               | 200; empty list is valid                   |
| GET    | `{{baseUrl}}/health?unexpected=1`    | 400, `code=VALIDATION_ERROR`               |
| GET    | `{{baseUrl}}/orders` without cookies | 401                                        |

For health, a Postman Tests script:

```javascript
pm.test('Application and database ready', () => {
  pm.response.to.have.status(200);
  pm.expect(pm.response.json()).to.include({
    status: 'ok',
    database: 'connected',
  });
});
```

Use the existing M4–M10 collections for separately authorized functional checks
with staging-only accounts and Paystack test mode. They can create orders,
consume stock and initiate refunds. Do not run entire collections against Truehost.
Also verify browser login, SMTP delivery, worker progress, signed webhook delivery
and graceful restart before declaring staging fully operational.

## Validation and remaining blockers

Validation results are recorded below after local checks. No live deployment,
Railway migration, provider delivery or Linux image smoke test is part of this run.
Remaining prerequisites: approve deployment; set secrets and HTTPS origins; verify
MySQL version/private connectivity; apply migrations; configure workers, domain,
proxy trust and SMTP; confirm trial resource capacity. The prior Prisma panic's
root cause remains unconfirmed.

Local validation completed on 2026-12-09:

- `npm run validate`: passed formatting, ESLint, strict TypeScript, all 472 tests
  across 14 files, Prisma generation and production build.
- `npx prisma validate`: passed; CLI/client both 6.19.3. The existing
  `package.json#prisma` deprecation warning concerns a future major upgrade and
  does not block Prisma 6 deployment.
- All ten migrations applied to the newly created local
  `cadna_railway_20261209_test` database on MariaDB 10.4.28. Test cleanup was
  explicitly authorized; no existing development, Truehost or Railway database
  was changed. The disposable schema is retained locally.
- Compiled `dist/server.js` started with `NODE_ENV=production`, a custom `PORT`,
  a three-connection URL and placeholder HTTPS/SMTP configuration. Readiness
  returned 200 with a connected database; SIGTERM exited cleanly with code 0.
  This does not test SMTP delivery.
- Initial sandbox run could not open HTTP sockets/connect to MySQL. The first
  unrestricted run passed 471/472 tests; the existing future webhook timestamp
  test (+301 seconds) crossed a one-second boundary into the accepted 300-second
  window. A full rerun passed 472/472. Payment logic and tests were not changed.
- Actual Railway MySQL and Linux/Railpack image behavior remain untested; Docker
  was unavailable locally. Verify these during an authorized staging rollout.

Files changed: `.env.example`, `README.md`, `package.json`, `package-lock.json`,
`src/server.ts`, `src/app.ts`, `src/config/env.ts`, and
`tests/unit/foundation.test.ts`. This deployment guide is new. `AGENTS.md`,
existing migrations, API contracts and milestone reports are unchanged; this is a
hosting preparation task, not a new feature milestone.

Recommended commit: `chore(deploy): prepare backend for Railway staging`.

## Webhook timestamp boundary investigation

GitHub preparation revalidation on 2026-12-09: `git diff --check` passed;
`npm run validate` passed formatting, lint, strict TypeScript, all 472 tests in
14 files (108.12 seconds), and the production build. `npx prisma validate` also
passed. The initial sandbox attempt was blocked by local socket/database access;
the authorized unrestricted run passed on its first attempt, without the webhook
boundary failure recurring. Only the guarded `DATABASE_URL_TEST` database was used
for integration tests. Fresh-database migration and production startup/shutdown
checks above are prior preparation results, not repeated in this GitHub-only run.

The existing test in `tests/integration/payments.test.ts` generates a signed
timestamp using `Math.floor(Date.now() / 1000) + 301` before sending an asynchronous
HTTP request. `src/modules/payments/payments.webhook.ts` reads the clock again and
rejects only when the absolute difference exceeds 300 seconds. If generation occurs
at second N and verification at N+1, the difference is exactly 300 seconds and the
valid signature is accepted (200), while the test expects 401. Even a short request
can cross a second boundary. The -301 case moves farther outside the window as
time advances and does not have this same race.

This explains the previously reported intermittent failure; it does not indicate
a signature bypass or a change to the documented inclusive 300-second tolerance.
A focused follow-up should freeze `Date.now` across signing and verification,
restore it after each test, and assert both accepted +/-300 and rejected +/-301
boundaries. Avoid freezing network timers. Increasing the offset alone would
hide the boundary coverage. Payment production code and tests remain unchanged
in this deployment preparation commit.
