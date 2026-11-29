# CADNA Mart API

Milestones 0–5: Node.js 22+, Express 5, strict TypeScript, Prisma 6.19.3, MariaDB, zod, Vitest and Supertest.

## Local setup with XAMPP

1. Install current Node 22 LTS (`nvm use`; tooling requires 22.12+; validated on 22.15.0) and start MySQL in XAMPP Manager. XAMPP ships MariaDB; Apache is not required.
2. Create two databases in phpMyAdmin or the XAMPP MySQL client:

   ```sql
   CREATE DATABASE cadna_mart CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   CREATE DATABASE cadna_mart_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```

3. Copy `.env.example` to `.env` only if you do not already have one. Set the actual host, port, username and password. Percent-encode URL credentials. XAMPP commonly uses port 3306 and local root without a password; use a dedicated password-protected account outside local development.
4. Generate `AUTH_ENCRYPTION_KEY` using the command in `.env.example` and add it to your existing `.env`. Run `npm ci`, `npm run db:deploy`, `npm run db:seed`, then `npm run dev`.
5. Open `http://localhost:3000/api/v1/health` and development Swagger UI at `http://localhost:3000/api/docs/`. Generated JSON is at `/api/docs/openapi.json`.

Prisma is constrained to version 6 (lockfile: 6.19.3) to retain the requested schema-based `DATABASE_URL` datasource configuration. See [Prisma datasource documentation](https://www.prisma.io/docs/orm/v6/prisma-schema/overview/data-sources). Migrations target MySQL/MariaDB, not SQLite. The schema includes settings, users, sessions, password resets, MFA challenges, recovery codes, authentication throttles the encrypted mail outbox, categories, products, ordered images and named specifications. The seed is idempotent and does not overwrite existing store settings.

## Configuration

`DATABASE_URL`, `CORS_ORIGINS` and `AUTH_ENCRYPTION_KEY` (64 hexadecimal characters) are required. Missing or malformed required configuration fails during import, with field names only in errors. `DATABASE_URL_TEST` is mandatory for tests; its database name must end in `_test` and differ from the application database. Other defaults are documented in `.env.example`. Authentication uses opaque database sessions rather than JWTs. SMTP configuration is documented in `.env.example`.

CORS origins are comma-separated exact origins without trailing slashes. JSON bodies default to 100kb. The API uses `/api/v1`, Helmet headers, generated request IDs, structured Pino logging and an in-memory per-IP rate limiter (100 requests/minute by default). Proxy trust is disabled; configure trusted proxy topology explicitly before deployment. Multiple replicas will need a shared rate-limit store. Request bodies and query strings are excluded from access logs.

Errors have `{ success: false, message, code, fieldErrors }`. Health returns `{ status, version, database }`, HTTP 200 when connected or 503 when disconnected. Startup requires a successful database connection. SIGINT/SIGTERM stop accepting requests and disconnect Prisma, with a ten-second shutdown deadline.

## Development and validation

- `npm run dev`: tsx watch.
- `npm run build` / `npm start`: compile, rewrite `@/` imports and run output.
- `npm run lint`, `npm run format`, `npm run format:check`, `npm run typecheck`.
- `npm test`: unit and real MariaDB integration tests. No automatic skips or mock fallback.
- `npm run test:unit`: HTTP middleware and helper tests without a live DB; test URL safety checks still apply.
- `npm run validate`: formatting, lint, types, tests, production build.
- `npm run db:migrate -- --name <change>`: author a development migration.
- `npm run db:deploy`: apply committed migrations.

Tests deploy migrations to `DATABASE_URL_TEST`, delete payments, orders, catalogue, authentication and settings rows before each integration test and after the suite, and disconnect. They never reset the development schema. Use a disposable test database: all its payment, order, catalogue, authentication and settings data is removed. A missing server is a test failure. CI runs MariaDB 10.11 and the complete validation command.

Husky runs lint-staged before commits, conventional commit validation for commit messages and full validation before pushes. After successful milestone validation, commit and push the milestone branch (user preference updated 2026-11-29). `npm ci` installs hooks automatically in a Git checkout.

See [API contract](docs/api-contract.md), [engineering rules](AGENTS.md), and [M0 report](docs/milestones/M0.md).

## Authentication operations

Run `npm run mail:work` alongside the development API to process password-recovery messages. With `MAIL_TRANSPORT=file`, messages are written to the ignored `.local-mail/` directory; they contain sensitive recovery links. Production requires HTTPS application URLs and SMTP; use `npm run mail:start` after building. Keep the encryption key stable and secret: replacing it makes existing encrypted MFA secrets and queued mail unreadable.

Create an administrator using `npm run admin:create`, supplying a JSON object on stdin with `email`, `fullName`, `password` (15–128 characters) and `role` (`SUPER_ADMIN`, `OPERATIONS_LEAD` or `CUSTOMER_CARE`). Use a secure input source; do not put passwords in command arguments or shell history. The first login requires TOTP enrollment and returns ten single-use recovery codes after verification. No default administrator is seeded.

Browser clients must use credentials-included requests and send `X-CADNA-Client: web` for writes. Authenticated writes also require `X-CSRF-Token` from login or the session endpoint. See the implemented M1 contracts in [API contract](docs/api-contract.md) and [M1 report](docs/milestones/M1.md).

## Catalogue

M2 exposes public categories, filtered/paginated products, product detail and home data under `/api/v1`. Apply migrations with `npm run db:deploy` before using these routes. No demo catalogue is seeded: an empty database returns empty lists. Products must be published and belong to active categories to appear. Prices and price filters are integer kobo; identifiers are UUID strings. Admin catalogue management is planned for M7. See [implemented contracts](docs/api-contract.md) and [M2 report](docs/milestones/M2.md).

## Terminal startup and Postman

Run `npm run dev` after starting MariaDB and applying migrations with `npm run db:deploy`. With `LOG_LEVEL=info` (or `debug`/`trace`) in your `.env`, startup logs include `Database connected successfully` followed by `API listening` and the port. Logs remain structured JSON. Connection failures log `Database connection failed during startup` and exit without starting HTTP. No database URL or credentials are logged.

Import `docs/postman/M2.postman_collection.json` into Postman. Its collection variable `baseUrl` defaults to `http://localhost:3000/api/v1`; change the port if your API uses a different one. Send **Health — database connection** first, then **Categories**, **Products**, and **Home**. No authentication or request body is needed. The Products request saves the first returned UUID as `productId` for **Product detail**. With no catalogue records, lists are empty and detail returns 404; create a published product in an active category before expecting the detail check to pass. The collection also includes invalid-input requests with expected 400/404 assertions. Prices are integer kobo.

## Cart quotes

M3 adds `POST /api/v1/cart/quote`. Send `X-CADNA-Client: web` and JSON `{"items":[{"productId":"<product UUID>","quantity":2}]}`; no login is required. The server checks publication and stock, and calculates integer-kobo totals from current prices. Only the `default` variant is supported. Empty carts return zero totals; unavailable lines return 409 with indexed errors. Quotes do not reserve stock or include delivery fees. See [M3 contracts](docs/api-contract.md) and [M3 report](docs/milestones/M3.md).

## Orders and checkout

M4 adds authenticated `POST /api/v1/orders`, `GET /api/v1/orders` and `GET /api/v1/orders/:id`. Apply the committed orders migration with `npm run db:deploy` before using them. Checkout accepts delivery/contact `customer` and M3-style `items`, requires the customer cookie, `X-CADNA-Client: web`, `X-CSRF-Token` and a UUID `Idempotency-Key`, and recalculates prices from the current catalogue. The order and stock decrements commit atomically. First creation returns 201; retry the same parsed body/key for 200 without creating another order. Changed input with the same key returns 409.

Orders retain contact and product snapshots and are visible only to their owner. History is paginated at 20 per page. Orders start pending; total equals subtotal. Stock remains allocated indefinitely in M4: payment, delivery fees, cancellation/expiry and stock release are future work and must be resolved before production checkout.

Import `docs/postman/M4.postman_collection.json`. Set `email` and `password` to an existing local customer account. Run Login, then Products to select an in-stock published product (or supply `productId` yourself). Create order generates an idempotency key if absent and saves the order ID. Replay, history and detail requests reuse the same variables. Clear `idempotencyKey` to intentionally create another order. These requests create real records and consume stock in whichever API your `baseUrl` targets; use local development data. See [M4 contracts](docs/api-contract.md) and [M4 report](docs/milestones/M4.md).

## Paystack payments

M5 adds payment initialization, status, verification and signed webhooks. Apply migrations with `npm run db:deploy`. Set `PAYSTACK_SECRET_KEY` and `PAYSTACK_CALLBACK_URL` together in your ignored `.env`; see `.env.example`. Use a Paystack test key for development. No key leaves payment provider operations disabled with 503. `PAYSTACK_CALLBACK_URL` is the frontend return page, not the webhook URL; the frontend return flow is not implemented here. Production callback URLs require HTTPS.

In Paystack, configure your publicly reachable API webhook URL as `/api/v1/webhooks/paystack`. If you enable a webhook signing secret, set `PAYSTACK_WEBHOOK_SECRET` to the complete whsec_ value. The server then requires timestamped Paystack-Signature headers and rejects legacy-only signatures. Without that setting it validates x-paystack-signature using your API key. Localhost cannot receive Paystack webhooks directly; authenticated manual verification works against the provider when credentials and networking are available.

Import `docs/postman/M5.postman_collection.json`. Set customer email/password and an existing unpaid M4 order UUID. Run Login → Initialize → open the returned Paystack checkout URL → complete payment in Paystack test mode → Verify → Payment status → Order detail. Do not send an amount, currency, reference or callback URL from Postman. A successful browser return does not mark an order paid; verified provider data does. Payment success advances the order to processing and adds paymentStatus=paid and paidAt. Retrying initialization uses the same stored reference; do not create another order to work around an uncertain payment.

The collection also includes an unsigned webhook rejection sample. Use Paystack's actual test-mode webhook delivery to exercise signed acceptance; do not put your secret API key in the collection. Automated integration tests simulate provider responses and validate signatures against disposable test secrets; no real Paystack request or charge is made.

Failed/abandoned payments retain inventory. Refunds, chargebacks, order expiration/stock release and automatic reconciliation remain future work; this milestone is not a production-launch sign-off. See [M5 contracts](docs/api-contract.md) and [M5 report](docs/milestones/M5.md).
