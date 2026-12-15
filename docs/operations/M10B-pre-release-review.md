# M10B pre-release engineering and deployment review

> Historical review. Current owner confirmations, fresh validation and release decisions are recorded in [controlled release preparation](M10B-controlled-release-preparation.md). Earlier autodeploy observations describe the configuration at the time of that review.

Review date: 13 December 2026. Acceptance run: `cadna-stg-20261211-774a7b83`.

## 1. Executive summary and decision

**NO-GO for publishing to the Railway-connected branch or deploying now.** The implementation is suitable for continued release review: no critical/high source-code vulnerability was identified, and the main safety properties are present. Release readiness is not established until autodeploy control, a populated MySQL 8.4 upgrade rehearsal, backup integrity/restore verification and the exact release artifact are verified.

This review used local source, Git metadata, saved acceptance evidence and official public documentation. No Railway CLI/control-plane queries, remote API requests, database access, backup/restore, provisioning, migration, deployment, commit, push or merge occurred. This new report is the only file changed during review; application source and existing acceptance artifacts are preserved.

## 2. Code review findings

The CLI is a thin explicit entry point; schemas, service and repository remain in the seller module. Shared target checks are isolated. No unnecessary dependency was introduced. package-lock.json is byte-identical to HEAD; package.json only adds the command. Existing API routes, session rules, MFA, CSRF, seller ownership and money calculations are unchanged.

Execution creates an inactive Seller and an OperatorAudit event in one short ReadCommitted transaction with no retry loop. Explicit fields override the existing active=true database default. Unique seller code and operation ID protect against duplicates, including concurrent races. No upsert, account creation, invitation, activation or public provisioning endpoint is introduced. Business-name similarity is not deduplicated; the unique business identifier is the approved code.

Dry-run and reconciliation branch before all inserts. The CLI imports configuration and Prisma but no server, worker, seed or migration entry point. Required Railway configuration is checked before dotenv import. Bounded stdin, a 30-second input timeout, strict schemas and fixed error codes protect the operational interface. Confirmation is checked by the service as well as explicit CLI mode selection.

Production-business execution remains outside the allowed target set. NODE_ENV=production is expected for the Railway staging runtime; it is not itself a production authorization. The hardcoded project/environment/service identifiers and expected host/port/database/commit provide target checks, not authentication of the person supplying input. Owner verification that the allowlisted infrastructure remains staging-only is still required before execution.

## 3. Findings by severity

| Severity                            | Finding and evidence                                                                                                                                                                                                                                                                       | Required disposition                                                                                                                                                                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| High — release control              | Live GitHub autodeploy state is unknown. The branch is already connected to Railway, and the documented pre-deploy command applies migrations. Local docs cannot prove that a push is safe.                                                                                                | Verify and, only with approval, disable autodeploy before publishing to the connected branch. Check pending deployments, GitHub workflows and preview triggers. Do not use push as a deployment experiment.                                         |
| Medium — compatibility assurance    | Local validation used MariaDB 11.4.14; saved Railway evidence reports MySQL 8.4.13. No populated ten-to-eleven migration upgrade test on matching MySQL is recorded.                                                                                                                       | Rehearse locally on disposable MySQL 8.4, with synthetic customer/admin/category fixtures present before applying only the new migration; compare before/after fixture contents and migration checksums.                                            |
| Medium — recoverability             | A current backup and successful restore rehearsal are not established by the evidence.                                                                                                                                                                                                     | Complete the separately authorized backup procedure below and verify a restore before migrating Railway.                                                                                                                                            |
| Medium — documented code limitation | src/lib/operator-target.ts compares current runtime commit to input; seller.provisioning.service.ts includes target.commitSha in inputHash. Old operation input fails after a new deployment; changing its commit invalidates the fingerprint.                                             | Keep uncertain operations on the same approved build until resolved. Approve a read-only historical reconciliation procedure or a separately reviewed code change before relying on cross-release recovery. Never edit old intent to force a match. |
| Low — audit evidence boundary       | operatorReference and approvalReference are supplied metadata. The table is not immutable against database administrators.                                                                                                                                                                 | Retain authenticated SSH/access records and approval references separately; restrict database permissions and do not describe a supplied string as authenticated identity. This is accurately disclosed in the runbook.                             |
| Low — input-file hygiene            | The runbook requires private files outside Git, but `*.private.json` is not generically ignored.                                                                                                                                                                                           | Keep inputs outside the repository and stage only the manifest below. An ignore-pattern improvement would need separate source/configuration approval. No private input is currently tracked.                                                       |
| Low — documentation/testing         | Original railway.md is a historical preparation snapshot; its “not deployed”/ten-migration text is not current operational evidence. Timeout firing, same-operation/different-code concurrency, populated upgrade and rolled-back-build reconciliation lack dedicated regression coverage. | Treat the snapshot as historical, use current ledger and this report, and add prioritized tests/documentation under separate approval. Do not relabel 505 + 37 as 542 tests.                                                                        |

No authentication/MFA bypass, active-seller shortcut, secret-bearing output or automatic uncertain-write retry was identified. The checks fail closed for missing/mismatched target metadata. The audit fingerprint represents normalized original intent, not proof that business fields remain unchanged after later approved updates.

## 4. Migration safety

The new SQL is one CREATE TABLE operator_audit statement. It does not ALTER, UPDATE, DELETE, DROP or rebuild existing application tables. It adds a primary key, unique operationId, seller/time index and a seller foreign key with ON DELETE RESTRICT and ON UPDATE CASCADE. Existing sellers remain unchanged and need no audit backfill; customer/admin/category records are not referenced by this migration.

All ten original migration files were compared byte-for-byte with HEAD and are unchanged, so their checksums remain unchanged. The new table's CHAR(36) sellerId and utf8mb4_unicode_ci collation match the saved sellers DDL. That saved DDL shows InnoDB. The new SQL does not explicitly specify ENGINE, so verify the target's default_storage_engine is InnoDB before application and verify the resulting table afterward.

The SQL uses MySQL 8.4-supported constructs; static compatibility is supported, but the matching-engine upgrade is not yet execution-certified. MySQL extends metadata locks across foreign-key relationships, so even additive creation can wait on activity involving sellers. Use a quiet deployment window and a bounded pre-deploy timeout approved in advance. No long table-copy/backfill is expected. See [MySQL foreign-key documentation](https://dev.mysql.com/doc/refman/8.4/en/create-table-foreign-keys.html).

Seller/audit DML atomicity is distinct from migration atomicity. InnoDB CREATE TABLE supports atomic DDL, but DDL implicitly commits and is not part of an application transaction. A table can be created while Prisma migration bookkeeping subsequently fails; inspect both before recovery. See [MySQL atomic DDL](https://dev.mysql.com/doc/refman/8.4/en/atomic-ddl.html).

## 5. Test assessment

Prior recorded full npm run validate passed formatting, lint, TypeScript, 505 tests in 17 files and production build. The final focused suite passed 37 tests in three files after four added scenarios; the final target-guard subset also passed 20 tests. The full 505 already includes the initial 33 provisioner tests. There are 509 distinct tests represented by those runs, but no recorded final single 509-test full-suite run.

Coverage includes rollback when audit creation fails, concurrent duplicate codes, lost commit acknowledgement with no retry, CLI modes, sanitized invalid input/configuration, actual connected database mismatch, restrictive audit relationships and normal activation/invitation/acceptance/login/suspension compatibility. Existing route regression coverage was preserved.

This review did not restart the disposable database or rerun npm run validate. It verified the prior log/report and inspected final source/tests; git diff --check passes. Known private acceptance values were checked against implementation/documentation files without displaying them. The Git tracked-file inventory contains .env.example, not .env or private fixture inputs. This is a scoped scan, not proof that arbitrary future inputs cannot contain secrets.

## 6. Git and deployment readiness

Repository: https://github.com/cycodedconcept/cadna-mart-api

Branch: feature/railway-deployment. HEAD: 1975a6b696d67bce733aa94f502b03a8f7532bee. Local cached origin/feature/railway-deployment equals HEAD (0 ahead/0 behind); no fetch was performed, so this is not a fresh remote assertion.

Tracked diff: three modified files, 35 insertions and 15 deletions, largely Prisma field alignment plus the new model. Thirteen additional implementation files are untracked (1008 lines when reviewed). This report is a separate fourteenth new file. Existing docs/postman/railway-staging is also untracked and must not be accidentally included with application code.

Node requirement remains >=22.12.0 <23; saved Railway runtime was 22.23.5. The CLI uses tsx from devDependencies and imports source files; production build compiles src only. Retain scripts, source, tsconfig, tsx and Prisma tooling in the image. Documented Railpack settings are RAILPACK_NODE_VERSION=22, RAILPACK_NODE_NPM_INSTALL="npm ci --include=dev", RAILPACK_PRUNE_DEPS=false and HUSKY=0. Build: npm run build. Start: node dist/server.js. Pre-deploy: npm run db:deploy, which invokes prisma migrate deploy. Healthcheck: /api/v1/health. These are repository-documented settings, not freshly verified live configuration.

The GitHub CI workflow validates against MariaDB and contains no Railway deployment command. Railway's GitHub integration is independent: connected-branch pushes trigger deployment when autodeploy is enabled. Therefore **a push may deploy; current toggle state is unverified**. Wait for CI is not a manual approval gate. See [Railway autodeploy controls](https://docs.railway.com/deployments/github-autodeploys).

## 7. Exact proposed commit manifest

Stage only these 16 implementation files after commit authorization:

```text
package.json
prisma/schema.prisma
prisma/migrations/20261211000000_operator_audit/migration.sql
scripts/provision-seller.ts
src/lib/operator-target.ts
src/modules/seller/seller.provisioning.schema.ts
src/modules/seller/seller.provisioning.service.ts
src/modules/seller/seller.provisioning.repository.ts
tests/integration/database.ts
tests/seller-provisioning-fixture.ts
tests/unit/seller-provisioning.test.ts
tests/unit/seller-provisioning-cli.test.ts
tests/integration/seller-provisioning.test.ts
docs/operations/seller-provisioning.md
docs/operations/seller-provisioning-review.md
docs/milestones/M10B.md
```

If this release report is approved for inclusion, explicitly add the seventeenth file: docs/operations/M10B-pre-release-review.md. package-lock.json is unchanged and needs no change. Exclude all docs/postman/railway-staging artifacts from the implementation commit; preserve them for a separately reviewed evidence commit. Exclude private inputs, backups, local runtime files and secrets. Do not use git add . or git add -A.

## 8. Proposed commit message

`feat(seller): add audited operator business provisioning`

## 9. Proposed pull request description

Title: Add inactive seller-business provisioning with atomic operator audit

Seller invitation acceptance requires an existing business, while business creation previously depended on the general seed. Add an explicit operator command that creates one inactive business and a durable audit event in one transaction. Existing MFA-protected administrator activation and invitation acceptance remain unchanged.

The command accepts bounded stdin, verifies the approved runtime/database target, supports dry-run and read-only reconciliation, and rejects duplicate codes/operation IDs without automatic retries. The additive operator_audit migration preserves existing business and acceptance records.

Validation: full npm run validate passed with 505 tests; final focused provisioning validation passed 37 tests including four additional safety scenarios. Local database: disposable MariaDB 11.4.14. Matching MySQL upgrade rehearsal, backup restore verification and live deployment-trigger verification remain release gates.

Deployment/provisioning require separate authorization. The audit table must be retained on code rollback. No Railway execution or Git publication is included in this review.

Select the PR base deliberately: this branch already includes deployment preparation and M10 seller-order work. A comparison against develop/main may include more than M10B. No PR was created.

## 10. Backup procedure — proposal only

1. Obtain explicit backup authorization and agree a quiet window: no provisioning, acceptance writes or concurrent DDL. Verify the project ab66d155-fe5d-4ef3-811d-06fd423504d0, environment 88abb218-3093-43c6-8ee4-87210febdbef and MySQL service 468f950e-7736-470b-b88d-cababb911fe5. Verify the API references this service. Record private host/port/database, SELECT DATABASE(), server UUID/version, current ten migration checksums and InnoDB engine evidence. Do not infer identity from the generic database name railway.
2. Record the existing customer ID, administrator ID and two category IDs from the ledger, plus row counts and private per-row integrity digests. Preserve the administrator MFA configuration and revoked-session state. Do not print hashes of passwords or MFA values in public reports.
3. Use an approved MySQL 8.4 client with verified secure connectivity to that exact target. Keep connection credentials in a mode-0600 defaults file outside the repository; never pass passwords in process arguments. Securely escrow the unchanged AUTH_ENCRYPTION_KEY separately from the dump, because restored encrypted MFA data depends on it.
4. Stream a complete logical dump, including _prisma_migrations and all application tables, directly into authenticated encryption. Illustrative client-side command, not executed:

```sh
umask 077
set -o pipefail
mysqldump --defaults-extra-file="$PRIVATE_MYSQL_CONFIG" \
  --single-transaction --quick --hex-blob --no-tablespaces \
  --set-gtid-purged=OFF --routines --events --triggers \
  --databases "$VERIFIED_STAGING_DATABASE" \
  | age -r "$BACKUP_PUBLIC_RECIPIENT" -o "$ENCRYPTED_BACKUP_FILE"
shasum -a 256 "$ENCRYPTED_BACKUP_FILE" > "$BACKUP_CHECKSUM_FILE"
```

Use only preinstalled/approved clients and encryption tooling. Do not install tooling into the API container as part of a backup. Confirm privileges for schema objects before starting. Require successful status from both commands and nonempty output; a partial dump is not a backup. --single-transaction depends on transactional tables and does not make concurrent DDL safe. See [MySQL mysqldump](https://dev.mysql.com/doc/refman/8.4/en/mysqldump.html).

5. Store ciphertext, checksum and a non-secret manifest in access-controlled encrypted storage outside Git and outside the Railway volume. Store decryption keys separately; verify access without printing them. Record timestamp, target identity, snapshot fixture digests and migration set. Apply the agreed retention policy.
6. Verify ciphertext checksum and decryption, then restore into an independently verified disposable MySQL 8.4 instance. A checksum alone does not prove restorability. Confirm tables, constraints, migration checksums, row counts and the exact customer/admin/category records. Do not start workers or send email from the restored copy.
7. Optionally create a separately approved Railway volume backup if the account permits it. Do not assume trial backups are already scheduled. Native backup restore stages a volume change and redeploys the database; it is a separate approval, not a harmless read. Keep the off-platform encrypted logical backup. See [Railway backups](https://docs.railway.com/volumes/backups).

## 11. Controlled Railway release sequence

1. Close the local MySQL upgrade/fixture-preservation test gap and review final artifact/validation. No Railway access is needed for that local gate.
2. Obtain publication authorization separately from deployment authorization. Before any connected-branch push, the owner must inspect and, if authorized, disable autodeploy for every affected service and review pending deployment/staged changes. Verify PR preview behavior too. Do not change any settings during this review.
3. Prefer a separately approved review branch that is not connected to a deployment service. A different branch is not automatically safe if preview triggers exist; verify them first. Stage the exact manifest, review staged diff/secret scan and commit/push only when authorized. Do not merge or update the connected branch until approved.
4. Complete the backup and restore gates before an approved Railway migration. Confirm no new acceptance writes occurred after the snapshot, or take a fresh authorized backup.
5. Approve an exact release commit and its additive migration together. With autodeploy still disabled, publish/update the deployment branch only after approval, then verify the commit the manual deployment will use. Keep unrelated staged Railway changes out of the release.
6. Manually trigger that approved release. Existing pre-deploy npm run db:deploy will apply the migration; authorization must explicitly include this database write. Do not run a second competing migration job. A pre-deploy failure blocks deployment and is not automatically retried by Railway; inspect before retrying. See [Railway pre-deploy behavior](https://docs.railway.com/deployments/pre-deploy-command).
7. Verify eleven expected migrations, audit table engine/constraints and preservation of previous fixtures through approved read-only checks. Verify deployed commit, Node/tsx/script availability, health and runtime logs. Do not provision from a mismatched or unverified build.
8. Only after separate business-input/provisioning authorization, run verified SSH preflight, dry-run, one execute, receipt recording and any needed read-only reconciliation. Include the temporary Mise PATH in each command invocation. Continue the bounded HTTP plan below only under its execution approval.

## 12. Rollback and recovery

- Migration failure: halt release and acceptance. Preserve logs privately; inspect _prisma_migrations and SHOW CREATE TABLE operator_audit. Do not reset, seed, delete audit records, blindly reapply SQL or mark a migration applied without exact schema verification. If DDL succeeded but bookkeeping failed, prepare a separately approved Prisma migration-resolution procedure matched to actual state. Diagnose long transactions/metadata locks before retrying; do not kill sessions casually.
- Startup failure after successful migration: retain the additive table and all data. Roll back to the approved prior application artifact after checking its pre-deploy behavior against the new migration history. An extra table is compatible with old application reads, but do not promise an untested rollback deployment will succeed. Keep provisioning paused and inspect health/logs. Application rollback must not invoke a down migration.
- Suspected corruption: first preserve a forensic backup of current state. Prefer restoring into a new isolated recovery database and verifying fixture integrity before any approved cutover. The dump uses --databases and may contain CREATE/USE/drop-table statements; only restore it into an isolated server, never casually replay it into a live database. Quiesce writes before an approved restore/cutover and account for all post-backup writes to avoid losing audit history.
- If a native volume restore is selected, review its staged volume replacement and database redeployment, retain the prior volume and reconcile subsequent writes. This requires explicit restoration authorization.
- After recovery, verify old fixture IDs/data, MFA key compatibility, migration state and revoked sessions. Never delete existing fixtures as a rollback shortcut. Record recovery point and any known data-loss window explicitly.

## 13. Bounded acceptance execution plan — not executed

Base path: /api/v1. Minimum two seconds after every response before the next request; sequential execution only, no automatic retries or redirects. Count transport failures and failed writes as attempts. Use secure run-local cookie/CSRF/challenge storage. Retain existing admin TOTP enrollment; do not enroll again. Obtain fresh TOTP privately immediately before verification.

SSH preflight, one seller dry-run/execute, read-only migration/fixture verification and log review are **not HTTP API attempts**, but still require their separate approval. Provision exactly one inactive business and one audit event; record IDs before HTTP activation. Create no additional customer, administrator or categories. Use an existing run category, one seller account, one uploaded image and one product.

| Attempt | Request/scenario                                                                | Expected                                         |
| ------- | ------------------------------------------------------------------------------- | ------------------------------------------------ |
| 1       | GET /health                                                                     | 200                                              |
| 2       | GET /categories                                                                 | 200; existing category fixtures present          |
| 3       | GET /products                                                                   | 200                                              |
| 4       | POST /admin/auth/login                                                          | 200; existing-MFA challenge, no enrollment       |
| 5       | POST /admin/auth/mfa/verify                                                     | 200; one admin session issued                    |
| 6       | GET /admin/auth/session                                                         | 200; approved admin identity/role                |
| 7       | PUT /admin/sellers/:sellerId with complete business fields and active=true      | 200; authorized approval, valid CSRF             |
| 8       | POST /admin/seller-invitations                                                  | 201; one invitation, token kept private          |
| 9       | POST /seller/auth/accept-invitation                                             | 201; one seller user, no login session yet       |
| 10      | POST /seller/auth/login                                                         | 200; one seller session issued                   |
| 11      | GET /seller/auth/session                                                        | 200; expected business association               |
| 12      | POST /seller/images with one valid binary image                                 | 201; capture owned image ID                      |
| 13      | POST /seller/products using that image and existing category                    | 201; draft, unpublished; capture version         |
| 14      | GET /seller/products/:id                                                        | 200; sellerId equals provisioned business        |
| 15      | GET /products/:id                                                               | 404; draft is private                            |
| 16      | POST /seller/products/:id/submit with current expectedVersion                   | 200; pending                                     |
| 17      | GET /admin/products/:id                                                         | 200; moderation evidence/current version         |
| 18      | POST /admin/products/:id/review, approve                                        | 200; approved/published                          |
| 19      | GET /products/:id                                                               | 200; expected integer-kobo prices and image      |
| 20      | GET /products                                                                   | 200; locate product in returned catalogue        |
| 21      | GET /seller/products/:id with admin token deliberately under seller cookie name | 403; role isolation, not cross-seller isolation  |
| 22      | GET /seller/images/:imageId with seller session                                 | 200; owned image bytes                           |
| 23      | POST /admin/products/:id/review, unpublish, latest version                      | 200; draft/unpublished                           |
| 24      | GET /products/:id                                                               | 404; publication removed                         |
| 25      | GET /seller/products/:id                                                        | 200; retained private draft and correct sellerId |
| 26      | POST /seller/auth/logout with CSRF                                              | 200; revoke seller session                       |
| 27      | GET /seller/auth/session with old cookie                                        | 401                                              |
| 28      | POST /admin/auth/logout with CSRF                                               | 200; revoke admin session                        |
| 29      | GET /admin/auth/session with old cookie                                         | 401                                              |
| 30      | GET /health                                                                     | 200                                              |

Use latest returned expectedVersion for each product state change; do not retry an ambiguous create/upload/invitation acceptance. Supply valid X-CADNA-Client and role-matched CSRF on protected writes. No live payments, orders, emails or worker starts are included. Unpublishing retains the product and image; it is not fixture deletion.

Thirty planned attempts leave **two reserve attempts**. Admin MFA completion plus seller login consume **two session slots**, leaving **one reserve slot**. Admin password login is a challenge, not an issued session. Do not schedule a second customer login. Reserve attempts are not permission for automatic retry; prioritize safe session revocation and reconcile uncertain writes through authorized read-only checks.

Ownership evidence covers correct own-business association and access, plus role isolation. **A genuine cross-seller denial test is skipped**: the one-business/one-seller fixture cap supplies no second tenant. Do not claim that swapping an admin cookie proves cross-tenant isolation. Existing local multi-seller tests provide regression evidence; a deployed cross-tenant test would need separate fixture authorization.

Stop on identity mismatch, unsafe input handling, unexpected authorization success, unexpected server failure, 429, uncertain write, or exhausted budget. Record latency failures honestly; initial admin login previously exceeded five seconds. If blocked, reserve remaining attempts for approved session revocation and do not silently continue dependent writes. Update the ledger only with confirmed results and keep both successful and failed attempts.

## 14. Final recommendation

**NO-GO now for connected-branch publication, Railway migration, deployment or provisioning.** The core implementation has no identified release-blocking security defect in this review, but operational gates remain open. Next approval should cover the local MySQL 8.4 populated-upgrade rehearsal and specific release-control/backup verification steps; it should not be interpreted as blanket deployment or fixture authorization.

Current budgets remain unchanged: **32 API attempts, three session slots**. No additional staging records or sessions were created by this review.
