# M12F — Consolidated validation and release readiness

## Disposition

**M12F local validation: PASS. Prior publication blocker resolved by explicit owner-approved whitespace correction and targeted migration revalidation.** This report is the pre-publication evidence snapshot; the resulting commit/tree and actual GitHub checks are reported in the PR and publication summary. M12G has not been executed. No merge, deployment, remote database access/migration, provider activation or real email is authorized.

Worktree `/private/tmp/cadna-m12-email`, branch `feature/m12-email-integration`, approved integration base `176380169ffc5a6896fc718c6b66d65973d1e0e8`. Fresh remote lookup matched that base; the feature branch was absent before publication. The local integration checkout remains older (`52ca5ee2a64642b8c16b78936eb0225802cd8f6c`); it was not modified or used as the release base. Earlier approved M12 changes and unrelated primary-worktree work are preserved.

## Combined architecture and scope review

Reviewed M12A assessment, M12B–E reports, AGENTS.md, full tracked diff and new source/test/schema files. Lifecycle: committed business event → encrypted MySQL outbox → atomic lease/claim → immutable encrypted request → transport → durable provider acceptance → authenticated raw-byte webhook → independent delivery evidence. Provider I/O is outside business/database transactions. Existing event authorization, seller/customer isolation, single-use token controls and API responses remain intact; only the approved webhook endpoint is added.

M12B supplies native-fetch Resend HTTPS with bounded response/timeout and stable job-derived idempotency keys, preserving SMTP/file. M12C supplies 14 shared branded HTML/text templates and transactional queueing. M12D retains outcomes, 90-second fenced claims, five-attempt retry bounds, provider pauses, a 23-hour conservative Resend recovery window, stale authentication-event cancellation and legacy quarantine. M12E verifies raw bytes with Svix, durably deduplicates signed event IDs, atomically reconciles separate delivery facts and stores early/unmatched events for bounded sweeps. No Redis, marketing, tracking, payment/logistics feature, new invitation API or automatic retention cleanup was added.

No material implementation defect was found in the consolidated review or full regression. No application/schema/migration correction was needed during M12F. Stale README statements about invitation delivery and unimplemented reliability were corrected. The temporary upgrade evidence harness needed BigInt serialization support; it was corrected outside Git, then the existing populated fixtures were captured and the upgrade completed without application changes or repeating the full suite.

## Final workflow inventory

All templates: `src/lib/mail/mail.templates.ts`; shared layout/tokens: `mail.layout.ts` and `mail.brand.ts`. Queue helper: `src/modules/mail/mail.outbox.ts`. Active means implemented queueing, not live provider activation.

| Identifier         | Recipient/event                                                    | Final disposition                                                           |
| ------------------ | ------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| welcome            | Customer after successful registration                             | Active transaction-bound queueing                                           |
| password-reset     | Active customer/seller/admin, matching existing recovery role      | Existing recovery preserved; expiry/supersession checks                     |
| password-changed   | Customer/seller/admin after successful reset                       | Active confirmation; separate password-change API deferred                  |
| seller-invitation  | Authorized seller invitation address                               | Active after authorized issuance; original private token response preserved |
| seller-activated   | Accepted seller manager or active managers of reactivated business | Active; no-op activation does not duplicate                                 |
| product-approved   | Active managers of the owning seller                               | Active after supported approved transition                                  |
| product-rejected   | Active managers of the owning seller                               | Active; private moderation note omitted                                     |
| seller-order       | Active managers of sellers in persisted checkout lines             | Active; no buyer contact/other seller details; not dispatch authorization   |
| order-confirmed    | Authenticated order owner's account address                        | Active after new committed order; not payment receipt                       |
| order-cancelled    | Active owner of unpaid expired order                               | Active for existing supported expiry/release event                          |
| mfa-activated      | Administrator completing initial enrollment                        | Active; regular MFA/recovery login does not send                            |
| payment-confirmed  | Customer                                                           | Template only; no trigger                                                   |
| delivery-confirmed | Customer                                                           | Template only; no trigger                                                   |
| settlement         | Seller                                                             | Template only; no trigger                                                   |

Administrator invitation, MFA deactivation, separate password-change, broader paid/fulfillment notifications and settlement execution remain deferred/unsupported. No new authentication, provisioning, payment or logistics API was introduced. Detailed required-data/trigger/coverage inventory remains in the [M12C report](M12C-email-workflows-implementation-report.md).

## Branding and previews

All fourteen templates retain the owner-approved frontend logo/palette and HTML/plain-text variants. Dynamic values are escaped and links are restricted to configured trusted origins and supported routes; reset/invitation tokens remain fragments inside encrypted payloads. No passwords, MFA secrets or payment-card information are included. Regenerated fourteen synthetic HTML/text previews at `/private/tmp/cadna-m12c-previews/index.html`; local logo embedding avoids remote asset fetches. All fourteen passed Chrome layout measurements at 390px and 900px (28 combinations), with external HTTP blocked; representative mobile invitation/desktop welcome screenshots were inspected. No horizontal overflow was observed. Existing preview artifacts were preserved.

This does not certify Gmail, Outlook, Apple Mail, dark mode or real delivery. Actual HTTPS logo hosting, seller acceptance-route behavior and all production frontend routes require owner verification before activation. The inspected customer frontend has `/reset-password`; no seller acceptance route was confirmed in that frontend. No frontend changes occurred.

## Reproducible dependencies and audits

One clean `npm ci --include=dev` completed successfully with lifecycle scripts and Husky enabled, using the exact candidate lockfile bytes. Prior shared dependency links were preserved outside the worktree; the worktree now has its own clean installation. Node 22.15.0 / npm 10.9.2 on macOS; Linux/runtime/native behavior remains a deployment prerequisite.

Only `svix@2.11.2` and transitive `standardwebhooks@1.4.2` were added. Existing resolutions/overrides match the approved base. Installed versions were checked against the lockfile: Prisma CLI/Client 6.19.3, Effect 3.22.1, cross-spawn 7.1.2, scoped minimatch 11.0.13 (existing unrelated root minimatch 3.1.5 unchanged). The official maintained verifier avoids custom application signature-protocol code. No `npm audit fix` or uncontrolled update occurred.

Full audit: **zero findings**. Omit-dev audit: **zero findings**. Audit results do not prove absence of all vulnerabilities. Warnings: deprecated `git-raw-commits@4.0.0`; npm reports ESLint 9.39.5 unsupported; Prisma package.json configuration deprecation and an available major-release notice. These existing support/upgrade concerns are recorded, not silently upgraded. M10C scoped overrides remain intact and need future upstream reassessment.

## Migration and regression evidence

All thirteen expected migrations are present: original eleven plus the M12D and M12E additive migrations. Original eleven bytes/checksums match the approved base. M12D matches its validated snapshot. M12E differs only by the owner-approved removal of one final blank line; both checksums and new validation are recorded below. No new migration was introduced by M12F. The [JSON evidence](M12F-final-validation-evidence.json) contains every migration SHA-256.

Clean disposable MySQL 8.4.13 migrated through all thirteen. A separate database was migrated through the original eleven, populated with synthetic pending/in-flight-like/expired mail jobs plus customer/category records, then upgraded through both new migrations. Original records/columns were preserved, all three legacy jobs remained ambiguous/legacy, all thirteen stored checksums matched, no pending migrations remained and Prisma reported no schema drift. Compiled application startup and local health returned 200 against the upgraded database while legacy jobs remained unchanged. No staging backup or remote database was used.

The complete established `npm run validate` passed: **670 unique tests across 23 files**, 265.95 seconds for the test phase. Formatting, ESLint, generated Prisma Client, TypeScript and production build passed. Separate Prisma schema validation passed. The final staged Git whitespace check failed on the extra blank line at EOF in the previously untracked M12E migration; earlier unstaged checks did not include that file. No overlapping historical test totals were added. Providers were mocked/denied by default; SMTP tests use mocks and file tests use synthetic local output. Normal pre-push governance may rerun validation; that mandatory run does not increase the unique test count.

Old mail workers must be stopped before any future migration. Legacy jobs must never be automatically adopted. API rollback does not undo the pre-deploy schema changes; preserve evidence and prefer forward recovery. See the [M12G runbook](M12G-controlled-deployment-runbook.md).

## Security and API documentation review

Reviewed the complete candidate inventory/diff locally; no external scanning upload. No real credentials, signing keys, recipients, database records, backup artifacts or private environment files are included. Public synthetic signing material and explicit placeholder API keys exist only for local examples/tests and must never be deployed. Reset/invitation tokens are generated at runtime, encrypted in outbox snapshots and never logged. Webhook history stores only bounded metadata/fingerprints, not raw bodies, recipient addresses or free-form diagnostics.

The exact webhook route verifies raw bytes before JSON parsing; timestamps, duplicate headers, event IDs, body limits and uniqueness are enforced. Existing CORS/Helmet/rate limits/auth controls remain intact. Webhooks remain disabled by default. Worker concurrency/leases/retry/sweep bounds remain intact; unknown provider IDs are not guessed from recipient addresses and ambiguous jobs are not blindly resent. Acceptance, recipient-server delivery and reading remain distinct. No real provider requests occurred during tests.

Eight local Postman collection JSON structures parsed successfully; M12E synthetic generation/signature validation and endpoint/OpenAPI behavior are covered by existing tests. The webhook contract includes configuration, signature requirements, disabled/invalid/duplicate/conflict/retry responses. Existing authentication/invitation API semantics are preserved. No cloud Postman publication or staging request occurred.

## Owner decision register

| Decision                                                            | Before GitHub publication                                        | Before live activation                                                      |
| ------------------------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Exact base/tree, complete validation, sanitized scope, normal hooks | Required; validated candidate and hooks preserved                | Reconfirm approved integration SHA                                          |
| Disabled Railway automatic deployment                               | Required; read-only control-plane confirmation for API and MySQL | Reconfirm; do not silently enable                                           |
| Legacy queued-email disposition                                     | May remain deferred                                              | Explicit reviewed disposition; quarantine until then                        |
| Encrypted request snapshot retention                                | Proposal only                                                    | Owner/privacy approval and capacity plan                                    |
| Delivery metadata retention                                         | Proposal only (90 days discussed)                                | Owner approval; no automatic deletion                                       |
| Webhook event retention                                             | Proposal only (90 days/review unmatched after 30)                | Owner approval and incident holds                                           |
| Unknown provider-ID correlation                                     | Documented limitation                                            | Authorized evidence/reconciliation procedure; no recipient guessing         |
| Bounce/complaint suppression                                        | Deferred                                                         | Explicit remediation policy; no automatic account disable                   |
| Monitoring thresholds/alert ownership                               | Proposed in runbook                                              | Named owner and operational alert verification                              |
| Sender domain/address                                               | Unconfirmed; not publication blocker                             | Verified domain, authorized sender, HTTPS availability                      |
| Resend account/subscription/pricing/quotas                          | Unconfirmed; no purchases                                        | Owner selection and current billing/limit confirmation                      |
| Actual email-client rendering                                       | Local browser previews only                                      | Controlled Gmail/Outlook/Apple Mail review                                  |
| Frontend invitation/reset routes                                    | Documented dependencies                                          | Actual trusted route/API compatibility verified                             |
| Public logo hosting                                                 | Approved asset, hosting unverified                               | Trusted HTTPS asset verified                                                |
| Worker rollout and real-send budget                                 | No activation authorized                                         | Explicit plan, old-worker shutdown, single new worker and fixed test budget |

M11 scoped manual-backup/recovery PASS is preserved. Unattended scheduling remains disabled/fail-closed. Safe scheduling, first scheduled verification, independent encrypted offsite storage, key escrow, backup failure monitoring, billing caps/alerts/current charges and PITR assessment remain outstanding.

## Release recommendation

Publication is blocked before commit: `git diff --cached --check` reports `prisma/migrations/20261219010000_mail_webhooks/migration.sql:41: new blank line at EOF`. Removing it would change the validated migration checksum, which M12F explicitly requires to remain unchanged. No whitespace-rule change or bypass was used. Await owner approval for this one-line correction, updated checksum evidence and affected migration revalidation. No full-suite repeat is necessary for a SQL-whitespace-only correction unless new concerns arise. The 56 reviewed files are staged; no commit, push or PR was created. Not approved for merge or M12G execution. Follow the runbook only after separate owner authorization. GitHub CI must be reported as actually available/pending/passed/failed; local validation is not a claim that GitHub CI ran.

## Complete candidate file inventory

- `.env.example`
- `AGENTS.md`
- `README.md`
- `docs/api-contract.md`
- `docs/milestones/M12.md`
- `docs/operations/M12-email-architecture-assessment.md`
- `docs/operations/M12B-resend-implementation-report.md`
- `docs/operations/M12C-email-workflows-implementation-report.md`
- `docs/operations/M12D-email-reliability-implementation-report.md`
- `docs/operations/M12E-webhook-implementation-report.md`
- `docs/operations/M12F-final-validation-evidence.json`
- `docs/operations/M12F-final-validation-report.md`
- `docs/operations/M12G-controlled-deployment-runbook.md`
- `docs/postman/M12E-webhooks-local.md`
- `docs/postman/M12E.postman_collection.json`
- `package-lock.json`
- `package.json`
- `prisma/migrations/20261219000000_mail_reliability/migration.sql`
- `prisma/migrations/20261219010000_mail_webhooks/migration.sql`
- `prisma/schema.prisma`
- `scripts/dev/resend-webhook-fixture.ts`
- `src/app.ts`
- `src/config/env.ts`
- `src/config/openapi.ts`
- `src/lib/logger.ts`
- `src/lib/mail/mail.brand.ts`
- `src/lib/mail/mail.delivery.ts`
- `src/lib/mail/mail.layout.ts`
- `src/lib/mail/mail.schema.ts`
- `src/lib/mail/mail.templates.ts`
- `src/lib/mail/resend.transport.ts`
- `src/modules/auth/auth.mail.ts`
- `src/modules/auth/auth.mfa.ts`
- `src/modules/auth/auth.service.ts`
- `src/modules/auth/mail-worker.ts`
- `src/modules/mail-webhooks/mail-webhooks.openapi.ts`
- `src/modules/mail-webhooks/mail-webhooks.routes.ts`
- `src/modules/mail-webhooks/mail-webhooks.schema.ts`
- `src/modules/mail-webhooks/mail-webhooks.service.ts`
- `src/modules/mail/mail.outbox.ts`
- `src/modules/mail/mail.repository.ts`
- `src/modules/mail/mail.worker.ts`
- `src/modules/management/management.service.ts`
- `src/modules/orders/orders.lifecycle.ts`
- `src/modules/orders/orders.service.ts`
- `src/modules/seller/seller.auth.ts`
- `src/modules/seller/seller.products.ts`
- `tests/integration/auth.test.ts`
- `tests/integration/database.ts`
- `tests/integration/mail-reliability.test.ts`
- `tests/integration/mail-resend.test.ts`
- `tests/integration/mail-webhooks.test.ts`
- `tests/integration/mail-workflows.test.ts`
- `tests/setup.ts`
- `tests/unit/mail-templates.test.ts`
- `tests/unit/mail-transport.test.ts`

## Cleanup and stop point

Disposable local MySQL container/network/tmpfs test databases were removed. The reviewed worktree, clean dependencies, previews, sanitized evidence, existing backups and unrelated worktrees are preserved. Automatic deployment remained disabled for API/MySQL in a fresh read-only check at 2026-12-19T19:17:29.678Z. No commit SHA, PR, GitHub CI run or mergeability result exists for this unpublished candidate.

## Authorized whitespace correction — closure recorded 20 December 2026

The owner explicitly authorized removal of the extra EOF blank line from the unpublished M12E migration and the associated checksum update. Git history/remote reference checks showed no published migration/feature branch; recorded applications were only to subsequently removed disposable local databases. Read-only Railway metadata showed the unchanged pre-M12 deployed commit. No remote database was accessed.

Original SHA-256: `13cafebc5f52e8e8a24debb29c3e5996744f551c81251b7eb2c6db8efd9ba0ed`.

Corrected SHA-256: `a2a0b211d55f2e5efd0888208dd62836d9e1ee230a59ff24b14a756225cd4354`.

Exact change: remove the single empty line following the final foreign-key statement (one LF byte), preserving that statement's normal terminating newline. SQL statements, columns, indexes, constraints and semantics are identical; all twelve other migrations are byte-identical. The exact unified diff is preserved in the JSON evidence.

Separate corrected-byte validation passed: clean thirteen-migration application, populated original-eleven upgrade, existing customer/category/mail-record preservation, legacy quarantine, all stored checksums, no pending migrations and no schema drift. Application, tests and dependencies remain unchanged. The historical 670-test run used the original migration bytes; it remains applicable to unchanged application code and is not relabelled as a corrected-byte run. Normal repository hooks may require a separate validation execution and are not bypassed.

The earlier blocked-status paragraphs are historical evidence of the discovered issue and are superseded by this authorized resolution. Final publication requires passing both unstaged and staged whitespace checks, unchanged remote base and disabled automatic deployment. No additional implementation change or migration was introduced.
