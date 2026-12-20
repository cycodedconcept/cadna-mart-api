# M12E — Authenticated email webhooks and reconciliation

## Scope and current disposition

Local implementation in `/private/tmp/cadna-m12-email`, branch `feature/m12-email-integration`, approved base `176380169ffc5a6896fc718c6b66d65973d1e0e8`. M12B–D work is preserved and unpublished. PASS for the authorized local scope; final validation evidence appears below. No Railway access, provider activation, real email, live webhook registration, remote migration or Git publication is authorized or performed.

## Provider contract verification — 19 December 2026

Official sources reviewed:

- [Resend verification](https://resend.com/docs/webhooks/verify-webhooks-requests): verify the original body and the three Svix headers; official SDK or Svix library supported.
- [Svix verification](https://docs.svix.com/receiving/verifying-payloads/how) and [header/secret contract](https://docs.svix.com/receiving/verifying-payloads/how-manual): `svix-id` remains the same across retries; timestamp describes the attempt; `whsec_` prefixes the base64 signing key. Multiple versioned signatures can be present.
- [Resend event types](https://resend.com/docs/webhooks/event-types): sent, delivered, delivery_delayed, bounced, complained and failed are distinct events. Delivered means recipient mail-server acceptance; complaints can follow delivery. Delays are temporary; failure means sending failed.
- [Delivered payload](https://resend.com/docs/webhooks/emails/delivered), [bounce payload](https://resend.com/docs/webhooks/emails/bounced), [failed payload](https://resend.com/docs/webhooks/emails/failed): event time is top-level `created_at`; correlation uses `data.email_id`, not RFC `message_id`. Bounce type and provider free-form diagnostics may appear; failed has a reason string.
- [Retries/replays](https://resend.com/docs/webhooks/retries-and-replays): repeated delivery attempts and manual replays are supported. Documented retry delays after preceding failures are immediate, 5 seconds, 5 minutes, 30 minutes, 2 hours, 5 hours, 10 hours and another 10 hours. Endpoint failures may cause provider-side disabling. Recovery needs monitoring and separately authorized replay.

The [official delivery FAQ](https://resend.com/docs/webhooks/create-webhook) specifies at-least-once delivery and explicitly does not guarantee arrival order. Attempt timestamp freshness is distinct from event time: an old event may arrive in a freshly signed replay. Tests explicitly reverse arrival order. Provider contract references are documentation evidence, not live account verification.

## Endpoint and authentication

`POST /api/v1/webhooks/resend` is registered before the global JSON parser. The exact case-sensitive, strict route uses `express.raw`, a 64 KiB limit and rejects compressed bodies and non-JSON content. Existing request IDs, sanitized HTTP serializers, Helmet, CORS and API rate limiting remain active. Browser sessions/CSRF do not authenticate this route; no other route receives an exception. Existing CORS preflight handling may answer OPTIONS without processing an event.

`RESEND_WEBHOOK_ENABLED` defaults false. A canonical bounded base64 `whsec_` secret is required when enabled, with at least 16 decoded bytes. `.env.example` contains an empty placeholder. SMTP/file/Resend configuration remains compatible and webhook configuration is independent of the sending transport.

The official Svix verifier receives the original Buffer. Header syntax/length and duplicate occurrences are checked first. The library verifies the signature and its default ±300-second attempt timestamp tolerance. No tolerance override is used. In pinned Svix 2.11.2, verify returns no parsed payload; JSON parsing and Zod validation explicitly happen only after authentication. Invalid UTF-8 or JSON is rejected. Unknown provider fields are stripped; unsupported event types, including open/click tracking, are rejected without persistence. Required common fields and event-specific details are bounded. Bounce details are required for bounced events; failure details are required for failed events.

Responses use existing error envelopes: 200 after durable persistence (including identical duplicates/unmatched); 400 malformed/unsupported payload; 401 authentication/timestamp failure; 404 disabled; 405 unsupported method; 409 authenticated ID/body conflict; 413 oversize; 415 encoding/media; 429 API limiter; 503 database failure with Retry-After 30. No raw error details are returned. A 200 does not imply a matching application job or successful delivery.

## Verification dependency

Added exact runtime `svix@2.11.2`, resolving `standardwebhooks@1.4.2` in the lockfile. Both are MIT; Svix requires Node >=22, compatible with the project. Only these two package entries were added; no existing package resolution or override changed. The official maintained implementation is preferred over maintaining a new application-specific signing protocol implementation using Node primitives. No SDK client is instantiated and verification makes no network call. Install scripts were disabled. npm's installation audit reported zero findings; this is not a proof of supply-chain security. Existing application encryption is unchanged.

## Persistence, duplicate conflicts and concurrency

The new additive migration `20261219010000_mail_webhooks` creates two tables, with no old-column changes or record updates:

- `MailWebhookEvent`: authenticated event ID primary key, raw-body SHA-256 fingerprint, event type, provider email UUID, event/receipt timestamps, allowlisted failure classification, optional job relation, reconciliation timestamp and next-check timestamp. Event ID uses explicit ASCII binary collation for case-sensitive uniqueness. No body, recipient, subject, token, signature or provider diagnostic is stored.
- `MailDeliveryEvidence`: one row per job containing separate sent, delivered, delayed, bounced, complained and failed timestamps, plus the latest event timestamp. Relations restrict accidental deletion of referenced jobs.

Receipt insertion, conflict checking and matching delivery updates share a short database transaction. Unique constraints survive process restarts. Event rows are locked; job-row locks serialize different events for the same message. Each event-kind timestamp advances only to its maximum, and every distinct authenticated receipt remains an audit row. Local transaction conflicts retry at most twice; exhaustion or other persistence failures return 503. No provider call occurs in a transaction. Tests inject failure after reconciliation and prove both evidence and receipt roll back together.

Same event ID with different raw bytes returns 409 without overwriting the original record. Fresh attempt timestamps/signatures for the same original body remain duplicates. Whitespace changes count as a conflicting body, intentionally. Digest storage is integrity metadata, not a copy of the payload.

## Explicit delivery semantics

Submission `MailJob.state`, attempts, acceptance timestamp and uncertainty are not overwritten by webhooks. Delivery evidence is an independent set of facts, not a single ranked state:

| Evidence                      | Interpretation                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| sent only                     | Provider accepted a send request; delivery not established.                                                               |
| delayed, no terminal facts    | Temporary delivery difficulty; a later sent event does not erase the delay.                                               |
| delivered                     | Recipient server accepted the message; delayed/sent arrivals cannot regress this evidence. No inbox-placement/read claim. |
| bounced or failed             | Preserve the adverse fact; no automatic resend or account action.                                                         |
| delivered plus bounced/failed | Expose conflicting terminal evidence for operator review, retaining both timestamps.                                      |
| complained                    | Preserve complaint regardless of arrival order; underlying delivery/failure facts remain available.                       |

For repeat events of the same kind, keep the latest provider event time; history retains older receipts. Temporary bounce classification, when explicitly supplied, is distinguished from permanent/unspecified bounce in the event record. Free-form bounce messages and failure reasons are never copied. Different failed reasons intentionally collapse to a sanitized generic delivery-failed code.

Proposed suppression policy: review hard bounces/complaints and offer verified recipient correction through a separately approved process. No user disabling, resend, authentication block or suppression management is implemented. Provider-side suppression behavior remains outside this application's control.

## Early, unknown and ambiguous events

Match only a single known Resend `providerMessageId` using its UUID representation. Duplicate job correlations, legacy jobs and unrelated/unknown provider IDs remain unmatched; SMTP IDs and recipient addresses are never used as a substitute. No fictional job is created. An ambiguous job with a known provider ID can receive separate delivery evidence while its submission outcome remains unchanged. An ambiguous job lacking that ID requires provider/operator evidence under a separate authorization; this implementation does not infer its identity or fetch data from Resend.

When enabled, the existing mail worker runs a bounded local reconciliation sweep after its mail batch. At most 50 due events are selected, with a five-second budget checked between transactions and shutdown checked before each transaction. An in-flight transaction remains bounded by its database timeout/retry policy. Unknown events move to a next-check time 15 minutes later to avoid starvation by old unknown IDs. Early arrivals reconcile after the worker commits an ID, normally within the next eligible sweep. If no worker is running, receipts remain durable until a worker/replay or separately approved local operational invocation processes them. There is no new worker deployment or timer service.

A reconciliation failure logs a fixed code and leaves durable events available for a later sweep. Webhooks do not change M12D retry policy or trigger resending. Existing safe idempotent recovery may still independently resolve submission uncertainty under M12D guarantees.

## Migration compatibility and rollout

All twelve pre-M12E migration SQL files remain byte-identical. Clean application of thirteen migrations and populated upgrade from twelve are tested locally. Existing jobs (legacy, accepted, processing) and paused-provider records are preserved byte-for-byte in the local upgrade fixture. Legacy quarantine is unchanged.

Stop all pre-M12D workers before any future M12 migration sequence: they ignore durable states and may send/delete quarantined jobs. M12D workers understand their existing schema but cannot reconcile new receipts; new API/worker rollout must be coordinated. Current deployed application columns remain compatible with the additive tables, but webhook activation requires the new code and migration. Keep the feature disabled until separate owner approval, backup/quiet window, provider target/secret verification, working HTTPS route, clock synchronization, worker plan, subscription to only the six supported event types and monitoring are ready. No old-worker downgrade, schema rollback/deletion or staging mail release is authorized. Prefer disabling processing and a reviewed forward fix while retaining evidence.

## Monitoring and retention proposal

Sanitized route logs distinguish accepted, duplicate, malformed, rejected-authentication, conflict and persistence failure. They contain event type/matched status and fixed codes, not headers or raw bodies. Worker logs report event-type totals, unmatched count and sweep results/failures. HTTP serializers omit all headers; explicit Svix-header/secret redaction adds defense in depth.

Proposed alerts: any conflicting ID, repeated persistence/reconciliation failure or complaint; sustained authentication failures above baseline; unmatched records older than 30 minutes; growing delay/bounce/failure counts. Distinguish expected unrelated events from a mapping failure. Monitor database/storage growth and provider endpoint disabling. No paid service, alert destination or dashboard was provisioned.

Proposed retention: keep minimal reconciled metadata for 90 days; review unmatched evidence after 30 days and preserve unresolved incidents until an approved disposition. No automatic cleanup is implemented. Review aggregate storage and privacy obligations before production; per-request bytes, field lengths, rate limits and sweep batches are bounded, but total history grows until approved retention exists. M12D encrypted-snapshot retention remains a separate owner decision.

## Local examples and validation

[Postman instructions](../postman/M12E-webhooks-local.md), [local collection](../postman/M12E.postman_collection.json), and `scripts/dev/resend-webhook-fixture.ts` provide synthetic signing examples. The helper uses only a public test key, loads no environment file, performs no request and prints no key. All six generated types were locally verified with Svix, and the collection parsed successfully. No manual API request or cloud publication was performed.

The generated OpenAPI and API contract include the endpoint and error responses. Automated integration tests use synthetic keys/payloads and denied-by-default provider fetch. The initial seven affected suites passed 191 tests, covering M12B/C/D compatibility plus 36 webhook cases. Additional final edge/middleware results are recorded below. Clean and populated migration paths passed; the populated database matched Prisma with no schema drift. All thirteen stored migration checksums matched their files. TypeScript, ESLint, production build, formatting and scope checks are finalized below. The existing Prisma configuration deprecation warning remains. The full regression suite is reserved for M12F; the full `npm run validate` wrapper is not invoked because it includes that suite.

## Remaining decisions and M12F

This is local implementation, not live signing-secret/account/domain verification, provider delivery acceptance, production readiness or operational monitoring acceptance. Owner decisions remain for webhook activation/secret handling, legacy mail disposition, retention, alerts, provider replay, unresolved correlation, suppression/remediation policy and coordinated worker rollout. No email branding change, tracking, remote access or deployment occurred.

M12F should run the complete regression suite on a clean local environment, review the combined M12B–E diff and migration checksums, reassess dependency audits, verify reproducible install/build, inspect logs and API contracts, and prepare sanitized publication only after explicit owner approval. Do not activate the provider or deploy as part of publication.

Preserve M11 scoped PASS and backlog: unattended backup scheduling remains disabled and fail closed; safe scheduling, first scheduled verification, independent encrypted offsite storage, backup/application-key escrow, failure monitoring, billing caps/alerts/current charges and PITR assessment remain open. Manual backups require the owner-confirmed quiet window.

## Final validation and changed files

- 220 distinct affected tests passed across overlapping runs: 191 tests in the initial seven affected suites; 63 in the expanded webhook/foundation/health subset; 46 in the final webhook suite. Do not sum the overlapping run totals. The final suite explicitly asserts that provider fetch was never called.
- Full TypeScript, ESLint and production build passed. Formatting, whitespace and local documentation-link checks passed. The existing Prisma package.json configuration deprecation warning remains.
- Both clean and populated local MySQL migration paths passed. The populated fixture preserved all prior columns/rows, legacy quarantine and provider pauses; all thirteen database migration checksums matched SQL. Schema drift check returned no difference. All twelve pre-M12E migration files and approved brand/layout/template files are byte-identical to the saved candidate.
- Manifest and lockfile agree; only Svix and standardwebhooks package resolutions were added. No private configuration was loaded for this work. Source/test review confirmed only synthetic signing fixtures; webhook history excludes bodies, addresses, credentials, signatures and provider free-form diagnostics. Private-key-block/access-key pattern checks found no matches in the M12E changes. This is scoped review, not a claim of universal secret detection.
- The disposable local MySQL container, network and tmpfs test storage were removed after validation. No existing backup was deleted.
- No commit, push, merge, live provider registration, real email, remote database access or deployment occurred. Earlier M12B–D work remains uncommitted and unpublished in the same worktree.

M12E changed-file inventory relative to the saved M12D candidate:

- `.env.example`
- `AGENTS.md`
- `docs/api-contract.md`
- `docs/milestones/M12.md`
- `docs/operations/M12-email-architecture-assessment.md`
- `docs/operations/M12E-webhook-implementation-report.md`
- `docs/postman/M12E-webhooks-local.md`
- `docs/postman/M12E.postman_collection.json`
- `package-lock.json`
- `package.json`
- `prisma/migrations/20261219010000_mail_webhooks/migration.sql`
- `prisma/schema.prisma`
- `scripts/dev/resend-webhook-fixture.ts`
- `src/app.ts`
- `src/config/env.ts`
- `src/config/openapi.ts`
- `src/lib/logger.ts`
- `src/modules/mail-webhooks/mail-webhooks.openapi.ts`
- `src/modules/mail-webhooks/mail-webhooks.routes.ts`
- `src/modules/mail-webhooks/mail-webhooks.schema.ts`
- `src/modules/mail-webhooks/mail-webhooks.service.ts`
- `src/modules/mail/mail.worker.ts`
- `tests/integration/database.ts`
- `tests/integration/mail-webhooks.test.ts`
- `tests/setup.ts`

## Authorized later checksum correction

During M12F publication, the owner authorized removal of one extra final blank line from the unpublished M12E migration. Original SHA-256: `13cafebc5f52e8e8a24debb29c3e5996744f551c81251b7eb2c6db8efd9ba0ed`; corrected SHA-256: `a2a0b211d55f2e5efd0888208dd62836d9e1ee230a59ff24b14a756225cd4354`. Normal terminating newline and all SQL semantics are preserved. M12E validation above used the original bytes; separate clean/populated corrected-byte migration checks passed and are recorded in [M12F evidence](M12F-final-validation-evidence.json). The other twelve migration checksums remain unchanged.
