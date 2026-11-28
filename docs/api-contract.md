# Frontend API contract inventory

Inspected 2026-11-16: `../cadna-mart/src`, including App routes, auth adapter/types, catalogue types/query/data, cart persistence/slice, checkout slice, order repository/types, account pages and footer.

## Observed calls

**The CADNA storefront makes zero HTTP API calls.** There is no fetch, axios, RTK Query or API client. Auth uses delayed mocks; catalogue uses static arrays; cart/orders use localStorage; newsletter only changes component state. Image assets are not API calls. Logout clears local state. No real payment, delivery, seller or investor integration exists.

**Admin frontend: reviewed from `cadna-admin.zip`, supplied after the initial M0 commit.** It contains a React/Vite UI prototype with seven pages, local state, mock arrays and simulated actions. There are **zero CADNA business API calls** in the supplied source. External images and Iconify icon loading are presentation dependencies, not CADNA endpoints. This supersedes the earlier note that admin source was unavailable.

## Proposed contracts replacing storefront mocks

The historical inventory below records **proposed** shapes; the implemented M1 section supersedes its authentication rows. Paths are relative to `/api/v1`, and were unimplemented in M0. Milestones are a proposed roadmap; no backend M1–M9 specification was supplied. Success responses use `{success:true,data:...}` except health. Errors use `{success:false,message,code,fieldErrors}`. All API money is integer kobo; current catalogue mock prices are naira and will require frontend conversion changes.

Shared response shapes:

- Profile: `id, fullName, email, phone` (server id is absent from mock).
- Category: `id, name, image`.
- Product: `id, name, categoryId, price, originalPrice, images[], description, stock, specifications{string:string}`.
- CartLine input: `productId, variantId, quantity`; current variant is `default`.
- OrderItem: `productId, name, image, quantity, unitPrice, total`.
- CustomerDelivery: `fullName, email, phone, address, city, state, instructions`.
- Order: `id, customerId, reference, createdAt, items:OrderItem[], subtotal, total, status, delivery{address,city,state}`. Status is pending/processing/shipped/delivered/cancelled; timestamps are UTC ISO, displayed in Africa/Lagos.

| Method | Proposed path             | Request fields                                                        | Response data                                                  | Page / source                                                                   | Milestone |
| ------ | ------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------- | --------- |
| POST   | /auth/register            | fullName, email, phone, password, confirmPassword                     | message (mock returns void)                                    | AuthPage register; auth/types.ts                                                | 1         |
| POST   | /auth/login               | email, password                                                       | profile: Profile; session cookie                               | AuthPage login; auth/adapter.ts                                                 | 1         |
| POST   | /auth/logout              | session cookie                                                        | message                                                        | AccountLayout; auth/slice.ts                                                    | 1         |
| POST   | /auth/forgot-password     | email                                                                 | generic message                                                | AuthPage forgot                                                                 | 1         |
| POST   | /auth/reset-password      | token, password, confirmPassword                                      | message                                                        | AuthPage reset; token is a required addition absent from mock                   | 1         |
| GET    | /account/profile          | session cookie                                                        | Profile                                                        | AccountPage /account; Redux profile                                             | 1         |
| PATCH  | /account/profile          | fullName, email, phone                                                | Profile                                                        | AccountPage /account/profile; updateProfile                                     | 1         |
| GET    | /categories               | none                                                                  | Category[]                                                     | HomePage, CataloguePage; static data                                            | 2         |
| GET    | /products                 | q, category, min, max, available, sort, page                          | items: Product[], total, page, pages                           | CataloguePage; catalogue/query.ts; 8 items/page; sort price-asc/price-desc/name | 2         |
| GET    | /products/:id             | id                                                                    | Product                                                        | CataloguePage detail; static lookup                                             | 2         |
| GET    | /home                     | none                                                                  | featuredProducts: Product[], categories: Category[], banners[] | HomePage; data/home.ts; grouping proposed                                       | 2         |
| POST   | /cart/quote               | items: CartLine[]                                                     | items: OrderItem[], subtotal, total, availability errors       | CartPage; OrderSummary; local selectors                                         | 3         |
| POST   | /orders                   | customer: CustomerDelivery, items: CartLine[]; Idempotency-Key header | Order                                                          | CheckoutPage; checkout/slice.ts submitCheckout                                  | 4         |
| GET    | /orders                   | pagination (proposed); session cookie                                 | orders: Order[], page, pages, total                            | OrdersPage, OrderDashboard; repository.list                                     | 4         |
| GET    | /orders/:id               | id; session cookie                                                    | Order                                                          | OrderDetailsPage, ConfirmationPage                                              | 4         |
| POST   | /newsletter/subscriptions | email                                                                 | message                                                        | StoreFooter; currently setSubscribed(true)                                      | 8         |

Cart add/change/remove/clear stay local in M3; no server cart CRUD is observed. Checkout sends product identifiers and quantities; the server calculates totals and assigns identity/reference. Never trust client totals, customerId or status. Ownership comes from the session. Browser repository `save` becomes server order creation, not an endpoint accepting arbitrary order records. Home/newsletter response shapes need agreement during integration.

## Proposed milestone ownership

| Milestone | Scope                                       | Evidence/status                                       |
| --------- | ------------------------------------------- | ----------------------------------------------------- |
| 1         | Authentication, sessions, customer profile  | Mock auth adapter                                     |
| 2         | Catalogue, categories, home data            | Static data                                           |
| 3         | Cart validation and pricing                 | Local cart selectors                                  |
| 4         | Order creation/history/details              | Demo checkout and local repository                    |
| 5         | Payments and verified webhooks              | No calls; provider contract pending                   |
| 6         | Delivery and fulfilment                     | No calls; provider contract pending                   |
| 7         | Admin roles and management                  | Admin ZIP reviewed; proposed contracts below          |
| 8         | Newsletter/content/settings                 | Footer mock; admin access/settings prototype reviewed |
| 9         | Integration hardening and release readiness | No additional observed calls                          |

M0 implements `GET /api/v1/health`: no request fields; response `status: ok|degraded, version: string, database: connected|disconnected`. Development-only `GET /api/docs/` serves Swagger UI; `GET /api/docs/openapi.json` serves generated OpenAPI.

## Admin ZIP review and proposed contracts

Source: `/Users/mac/Documents/cadna-admin.zip`, inspected 2026-11-16. Archive SHA-256: `0c4a101722da7ab9eb9c1bdd8537bf9b70b6658202ce557c23eb890d0fa97c90`.
Read `package.json`, `src/App.tsx`, and all seven `src/pages/*.tsx` files. No archive code or package scripts were executed. The ZIP was extracted into temporary storage; it is not vendored into the backend.

The following routes are **design proposals**, not observed HTTP requests or implemented endpoints. Paths are relative to `/api/v1`; success/error envelopes follow the conventions above. IDs, timestamps, pagination and invitation results below are server additions to UI-only models. Every protected admin route must enforce session authentication and a specific authorized role; sign-in/recovery routes instead require abuse controls and must not disclose account existence. Roles visible in the mock include Super admin, Operations lead and Customer care; the permission matrix remains to be agreed.

### Page inventory

| Browser page        | Source file            | Current behavior                                                                                 |
| ------------------- | ---------------------- | ------------------------------------------------------------------------------------------------ |
| `/`                 | AdminSignIn.tsx        | Email/password/remember-device form; delayed success alert; recovery and SSO alerts              |
| `/dashboard`        | OperationsOverview.tsx | Static metrics/chart/recent orders; local notifications; simulated export and new order          |
| `/order-control`    | OrderControl.tsx       | Local order search, payment/dispatch tabs, seller/date filters; simulated export and sign-out    |
| `/seller-directory` | SellerDirectory.tsx    | Local seller search/status/category filters; invite modal adds a mock row                        |
| `/catalog-control`  | CatalogControl.tsx     | Local search/category/availability filters; add and delete products in state                     |
| `/customer-care`    | CustomerCare.tsx       | Local case queue/filter/detail/create/status/delete; static service metrics; article placeholder |
| `/access-settings`  | AccessSettings.tsx     | Mock admin list/invites; local session timeout; static 2FA badge; other tabs are placeholders    |

### Proposed response shapes

- Admin: `id, name, email, role, status, avatar`; mock status is Active or Invite sent.
- AdminOrder: `id, customer, phone, seller, payment, fulfillment, total, createdAt`. Mock `payment` is Paid/Review/Unpaid; `fulfillment` is Packing/Dispatch due/On hold/Awaiting Payment/Dispatched. Mock `date` is a display string; proposed `createdAt` is UTC ISO. Dashboard additionally displays Shipped/Delivered/Pending.
- Seller: `id, name, joinedAt, category, orders30d, status, gmv30d`; mock uses display string `dateJoined` and Verified/In review status.
- AdminProduct: `id, name, sku, sellerId, seller, price, stock, status, categoryId, category`; seller/category IDs are additions. Mock status is Live/Low stock/Review.
- SupportCase: `id, title, customerId, customer, category, priority, status, createdAt, initials`. Mock has `time` display text and combines High priority/In progress/New in one `priority` field; proposed API separates urgency and workflow state.
- Paginated lists: `items[], page, pages, total`. Pagination is a server proposal; the mock filters full local arrays.

| Method | Proposed path               | Request fields                                                    | Response data fields                                                                                                                                                  | Page / source evidence                                                          | Milestone                   |
| ------ | --------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------- |
| POST   | /admin/auth/login           | email, password, rememberDevice                                   | admin: Admin, requiresMfa, challengeId when needed; session only after completed auth                                                                                 | AdminSignIn handleSignInSubmit                                                  | 1                           |
| POST   | /admin/auth/forgot-password | email                                                             | generic message                                                                                                                                                       | AdminSignIn handleForgotPassword                                                | 1                           |
| POST   | /admin/auth/logout          | session cookie                                                    | message                                                                                                                                                               | OrderControl handleSignOut                                                      | 1                           |
| GET    | /admin/overview             | from, to (proposed reporting interval)                            | revenue, revenueChangePercent, orderCount, awaitingDispatchCount, productCount, pendingProductReviewCount, openCaseCount, escalationCount, recentOrders: AdminOrder[] | OperationsOverview metrics/recent orders                                        | 7                           |
| GET    | /admin/analytics/sales      | period or from/to, interval                                       | points[{date,revenue}], currency                                                                                                                                      | OperationsOverview SalesPerformanceChart                                        | 7                           |
| GET    | /admin/reports/operations   | from, to, format=csv                                              | CSV report; column definitions pending reporting scope                                                                                                                | OperationsOverview handleExportReport (toast only)                              | 7                           |
| GET    | /admin/notifications        | page                                                              | items[{id,message,createdAt,readAt}], page, pages, total                                                                                                              | OperationsOverview notifications string array                                   | 7                           |
| PATCH  | /admin/notifications/read   | ids[] or all=true                                                 | updatedCount                                                                                                                                                          | OperationsOverview handleClearNotifications; proposes per-admin read state      | 7                           |
| GET    | /admin/orders               | q, tab=all/awaiting_payment/to_dispatch, sellerId, from, to, page | paginated AdminOrder[], counts{all,awaitingPayment,toDispatch}                                                                                                        | OrderControl filteredOrders/counts                                              | 7 (M4 order foundation)     |
| GET    | /admin/orders/export        | same filters, format=csv                                          | CSV: id, customer, phone, seller, payment, fulfillment, total, createdAt                                                                                              | OrderControl handleExportOrders (toast only)                                    | 7                           |
| GET    | /admin/sellers              | q, status, categoryId, page                                       | paginated Seller[], summary metrics                                                                                                                                   | SellerDirectory filters/stat cards; OrderControl seller filter                  | 7                           |
| POST   | /admin/seller-invitations   | name, email, categoryId                                           | invitationId, status, seller: Seller                                                                                                                                  | SellerDirectory InviteModal/handleInviteSubmit                                  | 7                           |
| GET    | /admin/products             | q, categoryId, availability, page                                 | paginated AdminProduct[], summary metrics                                                                                                                             | CatalogControl filteredProducts/stat cards                                      | 7 (M2 catalogue foundation) |
| POST   | /admin/products             | name, sku, sellerId, price, stock, categoryId, publicationStatus  | AdminProduct                                                                                                                                                          | CatalogControl AddProductModal/handleAddProduct                                 | 7                           |
| DELETE | /admin/products/:id         | id                                                                | id, archived=true                                                                                                                                                     | CatalogControl handleDeleteProduct; proposes archival to preserve order history | 7                           |
| GET    | /admin/cases                | priority, status, page                                            | paginated SupportCase[]                                                                                                                                               | CustomerCare CaseQueue                                                          | 7                           |
| GET    | /admin/cases/:id            | id                                                                | SupportCase                                                                                                                                                           | CustomerCare CaseDetailModal (local selection now)                              | 7                           |
| POST   | /admin/cases                | title, customerId, category, priority, status                     | SupportCase                                                                                                                                                           | CustomerCare NewCaseModal/handleCreateCase                                      | 7                           |
| PATCH  | /admin/cases/:id            | id; priority and/or status                                        | SupportCase                                                                                                                                                           | CustomerCare handleStatusChange                                                 | 7                           |
| DELETE | /admin/cases/:id            | id                                                                | id, archived=true                                                                                                                                                     | CustomerCare handleDeleteCase; retention policy pending                         | 7                           |
| GET    | /admin/support/metrics      | from, to                                                          | openCases, highPriorityCases, firstResponseMinutes, resolvedToday, knowledgeBaseGapCount                                                                              | CustomerCare stat cards/ServicePulse                                            | 7                           |
| GET    | /admin/team                 | page                                                              | paginated Admin[]                                                                                                                                                     | AccessSettings AdminTeamList                                                    | 7                           |
| POST   | /admin/team/invitations     | name, email, role                                                 | invitationId, admin: Admin                                                                                                                                            | AccessSettings AddAdminModal/handleAddAdmin                                     | 7                           |
| GET    | /admin/settings/security    | none                                                              | requireMfa, sessionTimeoutMinutes                                                                                                                                     | AccessSettings SecurityCard                                                     | 8                           |
| PATCH  | /admin/settings/security    | sessionTimeoutMinutes: 15/30/60/240                               | requireMfa, sessionTimeoutMinutes                                                                                                                                     | AccessSettings timeout select; 2FA badge is not a toggle                        | 8                           |

### Integration decisions still required

- SSO is an alert only: provider, protocol, callback and payloads are undefined. Reserve M1 design work; do not invent an implemented SSO contract. The 2FA “Required” badge has no enrollment/challenge flow; MFA must be designed alongside admin authentication before production.
- Marketplace rules, other access/settings tabs, analytics detail and knowledge-base article editing are placeholders. No request/response fields can be derived from them. Reserve marketplace/content design for M8, analytics for M7 and release verification for M9.
- Seller invitations currently collect email but discard it in the callback. The real invitation endpoint must send and persist the invitation securely. Mock invite statuses and generated avatars are not evidence of email delivery.
- Catalogue price, seller GMV and chart revenue are naira numbers; dashboard/order totals are formatted naira strings. API values must be integer kobo, with display formatting in the frontend. Dates must be UTC ISO, with reporting boundaries and display in Africa/Lagos.
- Payment, fulfilment and storefront order status need a documented mapping in M4–M6. Support priority/status must be separated, and product low-stock state derived from inventory rather than chosen as a publication status.
- Customer, seller and category names in forms must resolve to stable IDs. Summary metric names/definitions, report columns, permission matrix and retention policies are proposed until agreed.
- No API should be added for UI navigation, dropdown toggles, mock order simulation or opening a local modal. No product edit, seller approval or order fulfilment mutation call exists in this ZIP; these workflows require future specification.

## Implemented M1 contracts — 2026-11-17

These contracts supersede the authentication proposals above. Paths are relative to `/api/v1`. All success payloads below are inside `{success:true,data:...}`. Zod-generated OpenAPI is served at `/api/docs/openapi.json` in development. Bodies reject unknown fields; query and route parameters must be empty.

| Method | Path                                               | Request                                                                                                    | Success data                                                                      |
| ------ | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| POST   | /auth/register                                     | fullName, email, optional phone, password, confirmPassword                                                 | 201: profile; no session                                                          |
| POST   | /auth/login                                        | email, password                                                                                            | profile, csrfToken, expiresAt; customer cookie                                    |
| POST   | /auth/forgot-password, /admin/auth/forgot-password | email                                                                                                      | 202: generic message                                                              |
| POST   | /auth/reset-password, /admin/auth/reset-password   | token, password, confirmPassword                                                                           | message; revokes all account sessions                                             |
| GET    | /auth/session                                      | customer cookie                                                                                            | profile, csrfToken, expiresAt                                                     |
| GET    | /admin/auth/session                                | admin cookie, completed MFA                                                                                | admin, csrfToken, expiresAt                                                       |
| POST   | /auth/logout, /admin/auth/logout                   | corresponding cookie and CSRF header; empty body                                                           | message; revokes current session                                                  |
| GET    | /account/profile                                   | customer cookie                                                                                            | id, fullName, email, phone                                                        |
| PATCH  | /account/profile                                   | customer cookie and CSRF header; at least one of fullName, phone, email; currentPassword for changed email | profile, reauthenticate                                                           |
| POST   | /admin/auth/login                                  | email, password, optional rememberDevice                                                                   | requiresMfa: true, enrollmentRequired, challengeToken, expiresAt; no session      |
| POST   | /admin/auth/mfa/enroll                             | challengeToken                                                                                             | secret, otpauthUri; no session                                                    |
| POST   | /admin/auth/mfa/verify                             | challengeToken, six-digit code                                                                             | admin, csrfToken, expiresAt; admin cookie; recoveryCodes only on first enrollment |
| POST   | /admin/auth/mfa/recover                            | challengeToken, recoveryCode                                                                               | admin, csrfToken, expiresAt; admin cookie                                         |

Every write requires `X-CADNA-Client: web`; authenticated writes additionally require `X-CSRF-Token`. Clients must include credentials. Cookies are HttpOnly, SameSite=Lax, path `/`, and Secure with `__Host-` names in production (`__Host-cadna_customer`, `__Host-cadna_admin`); development omits the prefix. Customer sessions expire after 24 hours; admin sessions after 30 minutes, without sliding renewal. The two session types are separate. `rememberDevice` is accepted but does not extend sessions or bypass MFA. Auth responses disable caching.

Emails are trimmed and lowercased. New passwords require 15–128 characters and matching confirmation. An email change requires the current password, revokes all sessions/reset tokens and returns `reauthenticate:true`. Profile ownership always comes from the session. Admin responses add role (`SUPER_ADMIN`, `OPERATIONS_LEAD`, `CUSTOMER_CARE`); protected admin auth routes explicitly allow these roles and require completed MFA.

Reset links carry a 64-character hexadecimal token in the URL fragment (`/reset-password#token=...`); the frontend must extract it and submit it in the reset body. Tokens expire in 30 minutes, are single-use, and a new request invalidates earlier links. Admin password resets retain MFA. MFA challenges expire in five minutes and allow at most five verification attempts. TOTP steps cannot be replayed. First enrollment returns ten recovery codes once; each recovery login requires a fresh password challenge and consumes one code.

Login attempts share a database throttle of ten attempts per identity per 15-minute window; reset requests allow five and MFA verification fifteen. Profile email-change attempts allow ten. An additional per-process IP limiter covers auth routes (50 requests per 15 minutes), alongside the global limiter. Errors use the standard envelope and include validation (400), invalid credentials/challenges or missing sessions (401), forbidden role/header/CSRF (403), email/enrollment conflict (409), throttling (429), and sanitized internal failures (500).

SSO, email verification, trusted-device bypass, MFA rotation/recovery-code regeneration and business admin routes are not implemented. The frontend mock adapters have not been connected. SameSite=Lax cookies require a same-site deployment for browser authentication; cross-site hosting needs a separate cookie/CSRF deployment design.

## Implemented M2 contracts — 2026-11-22

The catalogue rows in the historical proposal are now implemented as follows. These public GET endpoints require no session. Responses use `{success:true,data:...}`; errors use the shared AppError envelope. Request bodies must be absent or empty objects; unknown or repeated query parameters are rejected.

| Endpoint                   | Request                   | Response data                                                                                                           |
| -------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/categories`   | No parameters             | Array of `{id,name,image}` for active categories, sorted by name then id; includes empty categories                     |
| `GET /api/v1/products`     | Optional filters below    | `{items:Product[],total,page,pages}` with eight items per page                                                          |
| `GET /api/v1/products/:id` | UUID product id; no query | Product; missing, unpublished and inactive-category products all return 404 `PRODUCT_NOT_FOUND`                         |
| `GET /api/v1/home`         | No parameters             | `{featuredProducts:Product[],categories:Category[],banners:[]}`; up to eight featured products, ordered by name then id |

Product contains `id,name,categoryId,price,originalPrice,images[],description,stock,specifications{string:string}`. Product and category IDs are UUID strings, replacing the frontend's numeric product IDs and category slugs. Prices are integer kobo from 0 through 9,007,199,254,740,991. `originalPrice` is required, at least `price`, and equals `price` when there is no discount. Images follow stored ascending position; specifications are keyed by name. Internal publication flags, image row IDs and timestamps are omitted.

Product query fields:

- `q`: trimmed non-empty name substring, at most 120 characters. Search follows the database's case-insensitive utf8mb4 Unicode collation. `%`, `_` and backslash are literal characters, not search wildcards.
- `category`: category UUID. An unknown or inactive category returns an empty list.
- `min`, `max`: inclusive integer-kobo bounds, written as decimal digits only; `min <= max`. No decimal fractions, exponent notation, signs, blanks or unsafe integers.
- `available`: `1` restricts to stock greater than zero; omitted or `0` includes out-of-stock products.
- `sort`: `name` (default), `price-asc`, or `price-desc`. All sorts use id ascending to break ties.
- `page`: decimal integer from 1 to 1,000,000, default 1. Pages above the result range clamp to the last page, matching the storefront. Empty results return `items:[],total:0,page:1,pages:1`.

Lists, detail and home only expose published products whose category is active. Out-of-stock products remain visible unless filtered. Pagination count and items, and the home sections, use repeatable-read transactions. Invalid inputs return 400, and database failures return a sanitized 500. Global CORS and IP rate limits still apply.

Categories, products, ordered images and named specifications are persisted in MariaDB. Products default to unpublished. Database constraints enforce safe nonnegative kobo, reference-price ordering and nonnegative stock. No mock products are automatically seeded. M2 adds public reads only: trusted database provisioning is needed until M7 management routes exist. Banner content remains reserved for M8 and returns an empty array. Frontend adapter changes, variant inventory, stock reservation and cart pricing are outside this milestone; M3 will calculate quotes from server prices.

## Implemented M3 contracts — 2026-11-23

`POST /api/v1/cart/quote` calculates a guest cart quote. It requires `X-CADNA-Client: web`, but no session or CSRF token: it reads public catalogue data and neither persists a cart nor changes stock. Global CORS, JSON body limits and rate limiting apply. Successful quotes use `Cache-Control: no-store`.

Request: `{items:[{productId,variantId?,quantity}]}`. Product IDs must be UUIDs (normalized case-insensitively); only `variantId: "default"` is supported and is the default when omitted. Quantities are JSON integers from 1 through 999. Accepts up to 100 distinct products; duplicates are rejected, including differently cased UUIDs. Empty carts are valid. Unknown fields, including prices, totals and customer IDs, and all query parameters are rejected.

Success: HTTP 200 `{success:true,data:{items,subtotal,total}}`. Each item contains `productId,variantId,name,image,quantity,unitPrice,total`, in request order. Image is the first stored image by ascending position or `null`. All prices and totals are nonnegative safe integer kobo recalculated from current server prices. `subtotal` is the sum of line totals and `total` equals `subtotal`; shipping, tax, discounts and payment fees are not calculated. Empty carts return empty items and zero totals.

Only published products in active categories can be quoted. A repeatable-read transaction provides consistent product and image data. If any line is unavailable, the entire quote returns HTTP 409 `CART_UNAVAILABLE`, with indexed `fieldErrors` such as `body.items.0.productId: ["Product unavailable"]` or `body.items.1.quantity: ["Only 2 available"]`. Missing, unpublished and inactive-category products have identical errors. No partial quote or hidden product details are returned. Availability errors take precedence over total overflow.

Invalid input returns 400 `VALIDATION_ERROR`; totals outside the safe integer range return 400 `CART_TOTAL_TOO_LARGE`. Missing/invalid client headers return 403 `CLIENT_HEADER_REQUIRED`, malformed JSON returns 400, oversized bodies return 413, throttling returns 429 and unexpected failures return sanitized 500 envelopes. OpenAPI is generated from the request and response zod schemas.

Quotes are advisory snapshots without a persisted ID, expiry guarantee or stock reservation. Cart editing stays local. M4 checkout must re-read prices and availability and enforce stock atomically; it must never trust this quote or client totals as order authority. No frontend changes, database migrations, variants, promotions, delivery or order persistence are included in M3.

## Implemented M4 contracts — 2026-11-28

All three routes require a customer session and return `Cache-Control: no-store`. Admin sessions cannot place or read customer orders. Ownership always comes from the session; no customer ID is accepted in requests. Success data is wrapped in `{success:true,data:...}`.

| Endpoint                 | Request                                                                                   | Success data                                                                           |
| ------------------------ | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `POST /api/v1/orders`    | `{customer,items}` plus `X-CADNA-Client: web`, `X-CSRF-Token`, and UUID `Idempotency-Key` | 201: Order; 200: existing Order on identical retry                                     |
| `GET /api/v1/orders`     | Optional decimal `page` from 1 to 1,000,000                                               | `{orders:Order[],total,page,pages}`; 20 per page, newest first, id descending for ties |
| `GET /api/v1/orders/:id` | Order UUID; no query                                                                      | Order; missing and other-customer orders both return 404 `ORDER_NOT_FOUND`             |

`customer` is a strict delivery/contact snapshot: `fullName` (trimmed 2–120 characters), `email` (normalized email, max 254), `phone` (max 32 characters, optional leading +, digits/spaces/parentheses/hyphens, 7–15 digits), `address` (2–500), `city` and `state` (2–120 each), and optional `instructions` (max 1000, defaults to empty). The contact email may differ from the account email; it does not change account identity.

`items` contains 1–100 distinct M3 cart lines: product UUID, optional `variantId:"default"`, and integer quantity 1–999. Duplicate IDs are rejected after lowercase normalization. Unknown body fields, client prices/totals, status, reference and customerId are rejected. GET bodies must be absent or empty objects, and repeated/unknown query parameters are rejected. Empty history returns `orders:[],total:0,page:1,pages:1`; out-of-range pages clamp to the last page.

Order contains `id,customerId,reference,createdAt,status,customer,delivery,items,subtotal,total`. IDs are UUIDs, reference is server-generated `CADNA-<UUID>`, and createdAt is a UTC ISO timestamp. `customer` is the full contact snapshot above; `delivery` contains address/city/state for compatibility with the proposed storefront order shape. Items contain `productId,variantId,name,image,quantity,unitPrice,total`; image may be null. Line order matches the request. All amounts are non-negative safe integer kobo. Snapshot reads never join current catalogue data, so price/name/image changes or product deletion do not change past orders. Internal request hashes and idempotency keys are never returned.

Creation locks the requested products and their categories, re-reads visibility/prices/stock, and saves the order, line snapshots and stock decrements in one MariaDB transaction. No quote or client total is trusted. Hidden/missing products and insufficient stock return 409 `ORDER_UNAVAILABLE` with indexed fieldErrors and no partial order or stock changes. Money overflow returns 400 `ORDER_TOTAL_TOO_LARGE`. Deadlock retries are bounded; exhausted retries return 409 `CHECKOUT_RETRY`, and clients should retry with the same key.

Idempotency keys are UUIDs, normalized to lowercase and scoped to the authenticated customer. Identical parsed input returns the existing order with 200 even if price, stock or product visibility later changes. A changed parsed payload with the same key returns 409 `IDEMPOTENCY_CONFLICT`; item order is significant. Defaults, trimmed fields and normalized IDs/emails are canonicalized before hashing. Concurrent duplicate requests create only one order and decrement stock once. Failed transactions do not consume a key. Keys are retained with orders without a separate expiry. A new key intentionally creates a new order.

Orders start `pending`, which does not imply payment. M4 allocates stock immediately by decrementing available inventory; it does not expire or release that allocation. No payment, delivery fee, tax, promotion, cancellation, status mutation or admin order endpoint is introduced. Total equals subtotal. Payment/fulfilment transitions and abandonment/cancellation stock release must be designed in later milestones before a production checkout launch. Customer deletion is restricted while orders exist; product IDs in order items deliberately have no foreign key so history survives catalogue removal. Frontend integration remains outstanding.

Errors use the standard AppError envelope: 400 validation/overflow, 401 missing/expired session, 403 role/client/CSRF failure, 404 missing/unowned order, 409 availability/idempotency/concurrency conflict, 413 body size, 429 rate limit, and sanitized 500 internal failure. Generated OpenAPI documents all routes and headers.
