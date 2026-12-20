# M12D — Email reliability implementation

## Disposition

PASS for authorized local implementation, 19 December 2026 (Africa/Lagos). Work remains uncommitted and unpublished in `/private/tmp/cadna-m12-email`, branch `feature/m12-email-integration`, approved base `176380169ffc5a6896fc718c6b66d65973d1e0e8`. M12B/C work and approved branding are preserved. This is not live provider, delivery or deployment acceptance.

## Persistence and state machine

The previous six-column encrypted outbox could not retain outcomes or fence concurrent workers. One additive migration, `20261219000000_mail_reliability`, extends MailJob and adds MailProviderControl. States are pending, processing, retry_scheduled, provider_accepted, permanently_failed, ambiguous and cancelled. Job UUID, category, provider/message ID, attempts, availability, submission intent, first submission, lease, claim UUID, sanitized failure code, acceptance/terminal timestamps and uncertainty survive processing. Provider acceptance is not confirmed delivery.

Pending/retry jobs enter processing through a conditional atomic update. A fresh UUID and 90-second lease fence every completion; updates require the current claim and an unexpired lease. Production uses the database UTC clock. Each process handles at most 20 jobs per batch, sequentially. Provider I/O occurs outside database transactions. Shutdown stops further claims and releases work whose submission has not begun; production network calls are bounded to at most 30 seconds. Initial rollout should use one worker; this is not a global provider rate limiter.

Expired claims without submission intent can retry. Intent is persisted before I/O, so a crash after that point is conservatively uncertain even if no request left the process. A failure saving provider acceptance escapes rather than being reclassified as provider rejection. Stale workers cannot record acceptance against a replacement claim. Recovery selects at most 100 expired leases per batch. Safe Resend recovery retries; other uncertain work enters ambiguous quarantine. No mail retention deletion runs.

## Retry, snapshots and ambiguity

Maximum five submission intents, initial 30-second exponential backoff with 0–25% jitter, backoff cap 30 minutes. Valid Retry-After seconds may extend that cap, subject to business expiry and the recovery window. The adapter accepts bounded nonnegative seconds up to one day; malformed values are ignored. Credential/configuration failures and daily/monthly quota exhaustion persist a provider-wide pause, preventing a retry storm. Review and explicitly resume after correction; no automatic unpause or new public administrative endpoint is supplied. Already in-flight requests on another worker may finish.

Permanent request rejection is not retried. Rate limits and definite temporary rejection are eligible for bounded retry. Network failure, timeout, malformed success and server uncertainty are conservatively ambiguous. A conflicting idempotency key is quarantined rather than replaced. Raw provider responses/errors are never used as operational failure text.

Before the first submission, an authenticated encrypted immutable snapshot freezes provider, sender, recipient, subject, HTML, text and links. The original encrypted payload becomes an encrypted empty object so there is only one retained body copy. Existing application encryption and job-bound associated-data protections remain in use. A stored transport fingerprint prevents automatic recovery after credentials or transport identity change. Sender changes do not alter an existing snapshot.

Resend uses stable `cadna-mail/<job UUID>` keys with the same request snapshot. Its documented retention is 24 hours; automatic recovery is conservatively limited to 23 hours from first submission, with a 30-second request margin. Recovery also requires unchanged transport identity, available attempts and valid business state. Outside those guarantees the job remains ambiguous for reconciliation. SMTP/file have no equivalent idempotency guarantee: uncertain outcomes are quarantined, while definite SMTP temporary rejection may retry. Exactly-once delivery is not claimed.

Provider references: [Resend idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys), [rate limits](https://resend.com/docs/api-reference/rate-limit), [error classifications](https://resend.com/docs/api-reference/errors).

## Stale business events and security

The outbox helper records template category and a token digest for reset/invitation jobs. Before preparation and again immediately before submission, the worker checks expiry, active account, reset authVersion and existing token record. Consumed, superseded or revoked tokens disappear from the existing tables and fail these checks. Accepted invitations similarly fail. Never-submitted stale work is cancelled; prior uncertain work remains ambiguous, avoiding a false claim that no email was accepted. Other categories use their job expiry.

There remains an unavoidable race between final database validation and external submission. Token expiration and single-use enforcement still apply when the link is used. No passwords, MFA secrets, plaintext tokens, bodies, recipient addresses or provider keys are added to operational logs. Logs contain identifiers, allowlisted codes and aggregate health. Existing M12C transactional enqueueing, isolation and HTML escaping remain intact; no public API or dependency changes were introduced.

## Migration and safe transition

All eleven existing migration SQL files are byte-identical to the approved integration. The twelfth migration adds columns/indexes and a control table without deleting records or changing old columns. Defaults mark legacy jobs ambiguous/category legacy, including inserts from an old producer. New producers explicitly create pending jobs. Never assume existing staging mail is safe to send.

**Stop all old workers before any future migration.** Old workers ignore new state and may send/delete quarantined rows. Old API inserts remain schema-compatible but will be quarantined; transition to the new API before enabling a new worker. Inventory and classify legacy jobs under a separately approved procedure; no automatic adoption is implemented. Currently deployed code has not been changed. Do not roll back to the old worker against this queue. For recovery, stop workers, retain the additive schema and snapshots, and prefer a reviewed forward fix. Dropping columns would lose evidence and is not an approved rollback.

Future deployment requires separate owner authorization, a current backup and quiet window, explicit legacy disposition, verified encryption-key continuity, sender/provider configuration, worker ownership and monitoring. No migration or database access occurred on Railway.

## Retention proposal — not enforced

Owner decision required: retain encrypted snapshots for up to seven days after accepted, cancelled or definitively failed outcomes; consider a shorter 24-hour limit for authentication content. Retain minimal operational metadata for 90 days. Preserve unresolved ambiguous and legacy jobs until reviewed, subject to an explicit privacy/legal retention decision. Do not automatically delete evidence or rotate away the key needed for recovery. Snapshots currently remain encrypted, including terminal jobs. Key escrow and access controls are operational prerequisites; no cleanup scheduler was added.

## Monitoring and recovery

Worker health logs expose state counts, oldest pending age, total/retry attempts, uncertain submissions, expired/recovered leases and paused providers. Missing state keys mean zero. Attempt counters represent durable submission intent, not proof of a provider request. Recovered lease count reports inspected expired candidates and may overlap between workers.

Proposed alerts: any paused provider or ambiguous job; oldest pending over five minutes for security mail or 15 minutes otherwise; recurring expired leases; sustained backlog growth. These are recommendations, not configured alerts. Investigate using job ID and sanitized metadata. Correct configuration and validate provider/account identity before an approved control-table unpause. Do not blindly reset attempts, reissue a new key or resend ambiguous jobs. Credential rotation intentionally stops automatic recovery; reconcile existing jobs first. No paid monitoring was provisioned.

## Validation

- 155 tests passed across mail-reliability, mail-resend, mail-workflows, auth, mail-transport and mail-templates suites. Synthetic recipients and mocked providers only; no real email requests. Deterministic clocks and faults cover competing claims, stale completion, lease/crash recovery, acceptance persistence failure, immutable requests, retry bounds, Retry-After, pauses, ambiguity, stale reset/invitation records, shutdown and transactional workflow compatibility.
- Clean disposable MySQL 8.4.13 application of all twelve migrations passed.
- Populated upgrade from eleven migrations passed using pending, in-flight-like and expired/exhausted legacy fixtures. Original columns/rows remained unchanged and legacy jobs became quarantined. All twelve stored migration checksums matched their SQL files. Schema drift check reported no difference.
- Full repository ESLint, TypeScript and production build passed. Existing Prisma package.json configuration deprecation warning remains.
- All eleven original migration files, package manifest/lockfile, API contract and M12C brand/layout/templates are unchanged. Formatting and whitespace checks are recorded at final closure below.
- Full regression is intentionally reserved for M12F; the full `npm run validate` wrapper was not invoked because it runs that suite. Its formatting/lint/type/build components were run with the affected tests instead.

## Changed implementation areas

New: `src/modules/mail/mail.repository.ts`, `mail.worker.ts`; `src/lib/mail/mail.delivery.ts`; `tests/integration/mail-reliability.test.ts`; the additive migration and this report. Updated: Prisma schema; shared mail schema/Resend adapter/outbox helper; auth mail facade and worker entry point; M12C service call sites to persist template categories; auth/Resend integration and transport unit tests; database fixture reset; milestone/assessment and operational guidance. All earlier M12B/C changes remain together in the worktree. The local node_modules symlink is tooling only and must not be published.

## Limitations and M12E scope

No live SMTP/Resend validation, deliverability confirmation, remote migration, deployment or worker activation. No new webhook/event receipt schema or endpoint. The provider/message-ID index prepares correlation, but ambiguous requests without a known provider ID may require provider evidence or an additional approved correlation design. M12E should implement signature-verified raw-body webhook handling, durable event deduplication/replay protection, monotonic/out-of-order reconciliation, explicit delivery/bounce outcomes and safe ambiguous resolution. Any further migration requires owner approval. Retention enforcement, alert ownership, controlled rollout and legacy disposition remain decisions.

M11 remains PASS only for infrastructure/manual backup and recovery. Keep unattended backups disabled and fail closed. Safe scheduling, first scheduled verification, independent encrypted offsite storage, backup/application-key escrow, failure monitoring, billing caps/alerts/current charges and PITR assessment remain open. Manual backups require an owner-confirmed quiet window.

## Final local closure

Formatting and `git diff --check` passed. The disposable MySQL container, network and tmpfs test storage were removed after validation. No existing backup was deleted. M12B/C changes remain uncommitted and unpublished; no Railway or live email service was contacted.

M12D file changes (existing implementation compared with the saved pre-M12D candidate) (plus operational guidance in `AGENTS.md`):

- `src/lib/mail/mail.delivery.ts`
- `src/lib/mail/mail.schema.ts`
- `src/lib/mail/resend.transport.ts`
- `src/modules/auth/auth.mail.ts`
- `src/modules/auth/auth.mfa.ts`
- `src/modules/auth/auth.service.ts`
- `src/modules/auth/mail-worker.ts`
- `src/modules/mail/mail.outbox.ts`
- `src/modules/mail/mail.repository.ts`
- `src/modules/mail/mail.worker.ts`
- `src/modules/management/management.service.ts`
- `src/modules/orders/orders.lifecycle.ts`
- `src/modules/orders/orders.service.ts`
- `src/modules/seller/seller.auth.ts`
- `src/modules/seller/seller.products.ts`
- `prisma/migrations/20261219000000_mail_reliability/migration.sql`
- `prisma/schema.prisma`
- `tests/integration/auth.test.ts`
- `tests/integration/database.ts`
- `tests/integration/mail-reliability.test.ts`
- `tests/integration/mail-resend.test.ts`
- `tests/unit/mail-transport.test.ts`
- `docs/milestones/M12.md`
- `docs/operations/M12-email-architecture-assessment.md`
- `docs/operations/M12D-email-reliability-implementation-report.md`
