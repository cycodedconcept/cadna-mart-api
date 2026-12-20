# CADNA Mart API

Milestones 0–10: Node.js 22+, Express 5, strict TypeScript, Prisma 6.19.3, MariaDB, zod, Vitest and Supertest.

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

CORS origins are comma-separated exact origins without trailing slashes. JSON bodies default to 100kb. The API uses `/api/v1`, Helmet headers, generated request IDs, structured Pino logging and an in-memory per-IP rate limiter (100 requests/minute by default). Proxy trust defaults to disabled; set `TRUST_PROXY_HOPS` only for a verified reverse proxy topology. See [Railway deployment](docs/deployment/railway.md). Multiple replicas will need a shared rate-limit store. Request bodies and query strings are excluded from access logs.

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

Run `npm run mail:work` alongside the development API to process password-recovery messages. With `MAIL_TRANSPORT=file`, messages are written to the ignored `.local-mail/` directory; they contain sensitive recovery links. Production requires HTTPS application URLs and SMTP or Resend; use `npm run mail:start` after building. Keep the encryption key stable and secret: replacing it makes existing encrypted MFA secrets and queued mail unreadable.

Create an administrator using `npm run admin:create`, supplying a JSON object on stdin with `email`, `fullName`, `password` (15–128 characters) and `role` (`SUPER_ADMIN`, `OPERATIONS_LEAD` or `CUSTOMER_CARE`). Use a secure input source; do not put passwords in command arguments or shell history. The first login requires TOTP enrollment and returns ten single-use recovery codes after verification. No default administrator is seeded.

Browser clients must use credentials-included requests and send `X-CADNA-Client: web` for writes. Authenticated writes also require `X-CSRF-Token` from login or the session endpoint. See the implemented M1 contracts in [API contract](docs/api-contract.md) and [M1 report](docs/milestones/M1.md).

## Catalogue

M2 exposes public categories, filtered/paginated products, product detail and home data under `/api/v1`. Apply migrations with `npm run db:deploy` before using these routes. No demo catalogue is seeded: an empty database returns empty lists. Products must be published and belong to active categories to appear. Prices and price filters are integer kobo; identifiers are UUID strings. Seller-owned catalogue management and admin approval are implemented in M7. See [implemented contracts](docs/api-contract.md) and [M2 report](docs/milestones/M2.md).

## Terminal startup and Postman

Run `npm run dev` after starting MariaDB and applying migrations with `npm run db:deploy`. With `LOG_LEVEL=info` (or `debug`/`trace`) in your `.env`, startup logs include `Database connected successfully` followed by `API listening` and the port. Logs remain structured JSON. Connection failures log `Database connection failed during startup` and exit without starting HTTP. No database URL or credentials are logged.

Import `docs/postman/M2.postman_collection.json` into Postman. Its collection variable `baseUrl` defaults to `http://localhost:3000/api/v1`; change the port if your API uses a different one. Send **Health — database connection** first, then **Categories**, **Products**, and **Home**. No authentication or request body is needed. The Products request saves the first returned UUID as `productId` for **Product detail**. With no catalogue records, lists are empty and detail returns 404; create a published product in an active category before expecting the detail check to pass. The collection also includes invalid-input requests with expected 400/404 assertions. Prices are integer kobo.

## Cart quotes

M3 adds `POST /api/v1/cart/quote`. Send `X-CADNA-Client: web` and JSON `{"items":[{"productId":"<product UUID>","quantity":2}]}`; no login is required. The server checks publication and stock, and calculates integer-kobo totals from current prices. Only the `default` variant is supported. Empty carts return zero totals; unavailable lines return 409 with indexed errors. Quotes do not reserve stock or include delivery fees. See [M3 contracts](docs/api-contract.md) and [M3 report](docs/milestones/M3.md).

## Orders and checkout

M4 adds authenticated `POST /api/v1/orders`, `GET /api/v1/orders` and `GET /api/v1/orders/:id`. Apply the committed orders migration with `npm run db:deploy` before using them. Checkout accepts delivery/contact `customer` and M3-style `items`, requires the customer cookie, `X-CADNA-Client: web`, `X-CSRF-Token` and a UUID `Idempotency-Key`, and recalculates prices from the current catalogue. The order and stock decrements commit atomically. First creation returns 201; retry the same parsed body/key for 200 without creating another order. Changed input with the same key returns 409.

Orders retain contact and product snapshots and are visible only to their owner. History is paginated at 20 per page. Orders start pending. M6 now requires a delivery quote and calculates total as subtotal + serviceProtectionFee + deliveryFee; see the current M6 workflow below. Stock remains allocated until fulfilment; cancellation/expiry and stock release remain future work.

Import `docs/postman/M4.postman_collection.json`. Set `email` and `password` to an existing local customer account. Run Login, then Products to select an in-stock published product (or supply `productId` yourself). Create order generates an idempotency key if absent and saves the order ID. Replay, history and detail requests reuse the same variables. Clear `idempotencyKey` to intentionally create another order. These requests create real records and consume stock in whichever API your `baseUrl` targets; use local development data. See [M4 contracts](docs/api-contract.md) and [M4 report](docs/milestones/M4.md).

## Paystack payments

M5 adds payment initialization, status, verification and signed webhooks. Apply migrations with `npm run db:deploy`. Set `PAYSTACK_SECRET_KEY` and `PAYSTACK_CALLBACK_URL` together in your ignored `.env`; see `.env.example`. Use a Paystack test key for development. No key leaves payment provider operations disabled with 503. `PAYSTACK_CALLBACK_URL` is the frontend return page, not the webhook URL; the frontend return flow is not implemented here. Production callback URLs require HTTPS.

In Paystack, configure your publicly reachable API webhook URL as `/api/v1/webhooks/paystack`. If you enable a webhook signing secret, set `PAYSTACK_WEBHOOK_SECRET` to the complete whsec_ value. The server then requires timestamped Paystack-Signature headers and rejects legacy-only signatures. Without that setting it validates x-paystack-signature using your API key. Localhost cannot receive Paystack webhooks directly; authenticated manual verification works against the provider when credentials and networking are available.

Import `docs/postman/M5.postman_collection.json`. Set customer email/password and an existing unpaid M4 order UUID. Run Login → Initialize → open the returned Paystack checkout URL → complete payment in Paystack test mode → Verify → Payment status → Order detail. Do not send an amount, currency, reference or callback URL from Postman. A successful browser return does not mark an order paid; verified provider data does. Payment success advances the order to processing and adds paymentStatus=paid and paidAt. Retrying initialization uses the same stored reference; do not create another order to work around an uncertain payment.

The collection also includes an unsigned webhook rejection sample. Use Paystack's actual test-mode webhook delivery to exercise signed acceptance; do not put your secret API key in the collection. Automated integration tests simulate provider responses and validate signatures against disposable test secrets; no real Paystack request or charge is made.

Failed/abandoned payments retain inventory. Refunds, chargebacks, order expiration/stock release and automatic reconciliation remain future work; this milestone is not a production-launch sign-off. See [M5 contracts](docs/api-contract.md) and [M5 report](docs/milestones/M5.md).

## M6 — Seller delivery quotes and fulfilment

Apply `npm run db:deploy`, then `npm run db:seed` to onboard **MBZ MALL** (3 Bello Ikosi Ketu Lagos) and **CSI GROCERY** (34 Doherty Street, Apongbon Market, Lagos Island, Lagos State). CSI has only the requested Lagos pickup; no Oyo pickup is seeded. Seeding is idempotent and preserves existing seller edits. Existing products are not assigned to sellers automatically; an operations administrator must assign them through `PATCH /api/v1/admin/delivery/products/:id/seller`.

This milestone uses **manual operations-approved route estimates**, because the supplied document does not specify a routing/logistics provider API. Customers submit items and an address to `POST /api/v1/delivery/requests`. Operations reviews the request and submits one route per seller, with meters, seconds and planned pickup time, to `POST /api/v1/admin/delivery/requests/:id/quote`. Customers read their priced request and submit its ID/version as `deliveryQuoteId` and `deliveryQuoteVersion` to checkout. New orders require these fields; the server adds delivery fees before Paystack initialization. Quotes expire after the configured interval or at pickup time, whichever comes first. Product/seller availability, item quantities, destination and quote ownership are rechecked during checkout.

Pricing is editable through `PUT /api/v1/admin/delivery/pricing`, using `expectedVersion` to prevent overwriting another edit. The base rates from the PDF, in kobo, are baseFare=105000, perKm=12500, perMinute=4500, minimumFare=150000 and adjustmentFee=50000; the user-approved commissionBps is 1000. The user-confirmed delivery commission is 10% deducted from the total fare (`deduct`), with the ₦500 adjustment charged once per delivery (`once`). These defaults are seeded without overwriting later operations edits. If pricing is absent, quote issuance fails with 503 rather than inventing a charge. `expectedVersion:0` initializes pricing; subsequent updates use the current version. Quote validity is configurable (5–1440 minutes).

Peak windows use Africa/Lagos at the planned pickup: 09:00–12:00 and 16:00–18:00, start inclusive/end exclusive. MBZ pickup is restricted to Monday–Friday 09:00–17:00 and Saturday 10:00–13:00; Sunday is closed. Toll/parking flags require a document-listed location. The calculator rounds distance/time components and commission upward to whole kobo, applies the minimum to the fare including adjustments, and totals separate seller shipments. Approved quotes freeze prices until expiry; this is not live traffic or dynamic dispatch pricing.

Only SUPER_ADMIN and OPERATIONS_LEAD can assign sellers, revise rates, issue quotes or update shipments. CUSTOMER_CARE can read operations data. All admin routes require an MFA-verified admin session; writes also require the client and CSRF headers. Paid orders have one shipment per seller. Operations records carrier and tracking reference when dispatching, then marks delivery; customers track through `GET /api/v1/orders/:id/shipments`. Overall status becomes shipped only when all shipments have left, and delivered only when all are delivered.

Import `docs/postman/M6.postman_collection.json`. Follow its descriptions for admin MFA, seller assignment, pricing setup, customer delivery request, operations quote, checkout and shipment tracking. Complete Paystack payment using M5 before dispatching. The frontend and a real logistics-provider integration are not included. Waiting/demurrage amounts are unspecified and never charged automatically; the document's return-policy text is informational and is not an automated denial of returns. Existing orders retain their original totals and may have no shipment records; no historical delivery fee is added retroactively.

M6 also implements the confirmed seller pricing: CSI Grocery prices include a 10% CADNA share; MBZ Mall prices receive a 10% markup. Stored product price/originalPrice are seller input prices, and catalogue display/filter/sort, cart and checkout use the derived customer price consistently. Buyers pay a separate 3% consumer service and protection fee on the product subtotal (including MBZ markup, excluding delivery). The grand total is subtotal + serviceProtectionFee + deliveryFee. Percentage amounts round up to whole kobo; internal order lines preserve seller amounts and CADNA commission for later reconciliation. These are accounting snapshots, not automated seller payouts. Historical orders and payments keep their saved amounts.

## M7 — Seller product management

Sellers now manage their own products through `/api/v1/seller/*`. An MFA-authenticated operations admin invites a manager for an existing seller business, then the manager sets a password and signs in with a separate seller cookie. Sellers upload images, create drafts and submit them for admin approval. Content edits unpublish the listing until reapproved; stock updates preserve approval. Every product write uses `expectedVersion` to prevent lost updates, including conflicts with checkout stock allocation.

Run `npm run db:deploy` and `npm run db:seed` before testing. Set `SELLER_APP_URL` for seller password recovery and add the seller frontend origin to `CORS_ORIGINS` when connecting a browser frontend. Production requires an HTTPS seller URL. No frontend is included. Import [M7 Postman collection](docs/postman/M7.postman_collection.json), fill in admin/seller credentials, and follow the ordered requests. Choose a PNG in the upload request's **Body → binary** tab. Initial invitations retain the existing private token response; M12 also queues an encrypted invitation email after authorized issuance commits. The seller frontend acceptance route must be verified before live delivery.

Images are validated, re-encoded to WebP and stored in MariaDB, with a 100-image quota per seller. The public image URL becomes available after product approval. Admins also manage categories and seller pickup details/suspension. See [M7 report](docs/milestones/M7.md) and [API contract](docs/api-contract.md) for scope and limits.

## M8 — Order expiry and reconciliation

Apply `npm run db:deploy` before running the new code. New checkout orders receive a payment deadline, default 30 minutes (`ORDER_PAYMENT_WINDOW_MINUTES`, 5–1440). Existing orders keep null deadlines and are not automatically expired.

Run `npm run orders:work` alongside the API, or `npm run orders:start` after building. For a scheduled single pass use `npm run orders:work -- --once`. The worker checks up to 50 eligible orders per batch, retries provider failures on later passes and logs only batch counts. Deploy one worker initially; supervise/restart it and alert on failed batches. Stop with SIGINT/SIGTERM to finish the current bounded batch and disconnect.

Unpaid expired orders release inventory exactly once when there is no payment or fresh provider verification confirms failure/abandonment. Uncertain payments retain inventory. Verified successful payments settle normally until release; successes received after release are marked `review_required` and require manual financial resolution. Inspect review-required payment records through controlled database access; refunds and a review dashboard are not included. Previously issued provider checkout links may still accept payment, so keep reconciliation and webhooks running after expiry. See [M8 contract](docs/api-contract.md#m8--order-expiry-and-payment-reconciliation).

## M9 — Payment review and refunds

Apply `npm run db:deploy` before using M9. Import [M9 Postman collection](docs/postman/M9.postman_collection.json) and run individual requests: admin login/MFA → review queue → inspect chosen payment/order → initiate refund → verify. Choose `paymentId` deliberately from the queue; refund initiation moves the full saved amount through Paystack. Use Paystack test credentials for local testing. Keep the same `refundKey` and reason on retries.

This milestone refunds verified late payments on orders already cancelled by M8. Read access includes CUSTOMER_CARE; only SUPER_ADMIN and OPERATIONS_LEAD can initiate or verify refunds. The original order and inventory stay cancelled/released. `refunded` is a new payment status; adapt clients to display it. General returns, partial refunds and active-order cancellation are not included.

Keep `npm run orders:work` (or production `npm run orders:start`) running to refresh refund statuses. The worker never initiates refunds. Unknown submissions need verification or a retry of the original request; failed/needs-attention refunds require provider-side investigation, followed by verification. View audit history through the admin payment detail. No bank details, API keys or raw provider payloads are stored in these records. See [M9 API contract](docs/api-contract.md#m9--admin-payment-review-and-late-payment-refunds) and [Paystack refund reference/recovery documentation](https://paystack.com/docs/payments/refunds/).

## M10 — Seller orders and earnings

Import [M10 Postman collection](docs/postman/M10.postman_collection.json). Sign in as a seller, list orders, select an owned order and inspect its items/pickup status. Seller responses include buyer name, delivery address, city and state under customer, while excluding buyer phone/email and raw nested snapshots. Other sellers' items and financial totals are hidden.

`GET /api/v1/seller/earnings` returns the seller's saved item totals, CADNA commission and seller amounts for successfully paid active orders. Optional `from` and `to` ISO timestamps select a paidAt period (inclusive start, exclusive end). These are statements, not payouts. Historical order-item ownership controls access even if a product is later reassigned or deleted. See [M10 contract](docs/api-contract.md#m10--seller-orders-and-earnings).

## M12 — Transactional email and delivery reliability

Select `MAIL_TRANSPORT=resend`, privately supply `RESEND_API_KEY`, reuse `MAIL_FROM`, and optionally set `RESEND_TIMEOUT_MS` (default 10000, integer 1000–30000). SMTP/file remain supported; file is forbidden in production. Existing branding is shared by 14 HTML/plain-text templates. Business transactions enqueue encrypted jobs; API controllers never send mail directly.

The MySQL worker retains durable outcomes, uses fenced claims and bounded retries, and preserves immutable encrypted requests. Resend uncertain recovery uses the same request/key within a conservative 23-hour window. Uncertain SMTP/file work is quarantined. Provider acceptance is not delivery or exactly-once processing.

`POST /api/v1/webhooks/resend` verifies raw bytes with Svix and records independent delivery evidence with durable replay protection. `RESEND_WEBHOOK_ENABLED=false` is the default; provide the private signing secret only for a separately approved activation. See [local webhook/Postman instructions](docs/postman/M12E-webhooks-local.md).

**Stop every old mail worker before the two M12 additive migrations.** Legacy jobs remain quarantined. Do not deploy or start workers simply because the branch is published. Follow the [M12G controlled runbook](docs/operations/M12G-controlled-deployment-runbook.md), including a fresh approved encrypted backup, key continuity, provider/frontend checks and an explicit real-send budget. No automatic retention deletion or unattended backup scheduling is enabled.

See [M12F validation](docs/operations/M12F-final-validation-report.md) for full regression, migration checksums, remaining decisions and publication status. Gmail/Outlook/Apple Mail rendering and public HTTPS logo availability still require verification; local browser previews are not email-client certification.
