# M10B release verification and migration rehearsal

> Historical review. Current owner confirmations, fresh validation and release decisions are recorded in [controlled release preparation](M10B-controlled-release-preparation.md). Earlier autodeploy observations describe the configuration at the time of that review.

Completed activities span 13–14 December 2026. Acceptance run: `cadna-stg-20261211-774a7b83`. Detailed sanitized results: [verification evidence](M10B-release-verification-evidence.json). Earlier pre-release findings remain historical; this report records which gates have now been closed.

## 1. Executive summary

The staging backup was created securely, authenticated and restored into a separate local MySQL **8.4.13** server. All original data and schema semantics matched. The pending audit migration was applied only locally with `npm run db:deploy`, taking **3,984 ms**. All eleven migrations are complete; the original ten migration records/checksums and all original application records remained unchanged.

All **12 populated-database provisioning/application checks** and **five cross-deployment simulations** passed. The full `npm run validate` pipeline also passed: **509 tests across 17 files**, formatting, lint, TypeScript and production build.

**Current deployment decision: NO-GO for a push to the connected branch or deployment in the current configuration.** Railway autodeploy is confirmed enabled, with Wait for CI disabled. Publication could therefore trigger both deployment and its migration command without a separate approval. No Railway setting, database record, application source or Git history was changed.

## 2. Railway deployment configuration findings

Read-only CLI status, GraphQL queries and SSH inspection verified:

| Item                    | Observed value                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------ |
| Project                 | cadna-mart-staging; ab66d155-fe5d-4ef3-811d-06fd423504d0                             |
| Environment             | production, exclusively used for staging; 88abb218-3093-43c6-8ee4-87210febdbef       |
| API service             | cadna-mart-api; c69b74cf-29e7-459f-a58f-896d384f5224                                 |
| Database service        | MySQL; 468f950e-7736-470b-b88d-cababb911fe5                                          |
| Active API deployment   | 2a7a6291-0656-42a9-ae5c-98bb4961f0d8; SUCCESS                                        |
| Active commit           | 1975a6b696d67bce733aa94f502b03a8f7532bee                                             |
| Repository              | cycodedconcept/cadna-mart-api                                                        |
| Connected branch        | feature/railway-deployment                                                           |
| Autodeploy query        | enabled=true; canEnable=true                                                         |
| GitHub trigger          | Matching repository, branch, project, environment and service; checkSuites=false     |
| Build / start           | npm run build / node dist/server.js                                                  |
| Pre-deploy              | npm run db:deploy                                                                    |
| Pre-deploy timeout      | null in active deployment manifest; no explicit bound recorded                       |
| Restart policy          | ON_FAILURE, maximum 10 retries in active manifest                                    |
| Database                | MySQL 8.4.13, InnoDB; matching server UUID through API and MySQL service connections |
| Available backup client | Existing /usr/bin/mysqldump, version 8.4.13                                          |

**Yes: a normal push to this connected branch is configured to trigger an automatic deployment.** Wait for CI is not enabled. No setting was toggled. These observations were captured during the 13 December inspection; recheck immediately before any future publication because they are mutable configuration. Current active-manifest values supersede older preparation-doc assumptions such as three restart retries.

## 3. Backup procedure and integrity evidence

The API runtime and MySQL SSH service identities were verified independently and matched the same private staging database server UUID. A read-only baseline recorded all 24 base tables, 30 rows, ten migration records and schema/data hashes. Database contents and authentication records were never printed.

Used the existing MySQL 8.4.13 mysqldump inside the verified database service with `--single-transaction --quick --hex-blob --no-tablespaces --set-gtid-purged=OFF --routines --events --triggers --skip-comments`. Credentials were supplied through the remote process environment, not command-line passwords. No public networking or software installation was required. The dump selected the verified database without embedding CREATE DATABASE/USE commands.

SSH stdout was encrypted directly using AES-256-GCM with a random 32-byte key and 12-byte nonce. The header is authenticated as AAD; a 16-byte tag is retained. No plaintext dump was written to disk. This is an application-data backup, not a copy of MySQL server accounts or service credentials.

- Backup timestamp: **2026-12-13T12:40:43.772Z** (13:40:43 WAT).
- Ciphertext size: **35,528 bytes**; authenticated SQL length: 35,492 bytes.
- SHA-256: `9080673ea729f1a6983322b6f4a2677f935f974dc3ea5a9811c0d90781b69124`.
- Location: `/Users/mac/.codex/backups/cadna-mart/M10B-20261213/encrypted/staging.sql.aes256gcm`.
- Ciphertext and separate key file: mode 0600. Backup directory: mode 0700.
- A manifest, checksum file, verification-only Node utility, recovery-format notes and private rehearsal evidence are retained outside Git beside the backup.

Checksum verification, GCM authentication and an actual restore all succeeded. The key is held separately from ciphertext but on the same host; this is not yet independent offsite disaster-recovery storage. Preserve both files and arrange approved separate key custody/off-host retention before relying on host-loss recovery. The original application AUTH_ENCRYPTION_KEY remains in its existing runtime/secret store and was not exported. Preserve it independently: restored encrypted administrator MFA data depends on it.

## 4. Local restoration results

Host free space was approximately 25 GiB. Docker reported 8,221,093,888 bytes of memory and four CPUs; the new MySQL service was capped at 2 GiB/two CPUs and bound only to 127.0.0.1:33317. It uses a new named local Docker volume, not a development or Railway volume.

Local target: `cadna_m10b_rehearsal_20261213_test`, MySQL **8.4.13**, container `2fe42dc5e291`. The local server UUID differs from Railway. The restore guard verified the local Unix Docker context, project/image/loopback mapping, exact database identity and zero existing tables before loading SQL. Integrity was authenticated before plaintext was sent to the local client.

Docker's engine initially stopped responding. After explicit user approval, Docker Desktop was restarted; a local healthcheck variable-expansion issue was corrected in temporary configuration only. No remote infrastructure was restarted. The restore then completed on 14 December.

All 24 original tables and all 30 rows were restored, including all ten migration records, ledger customer/admin/category fixtures and associated authentication data. No worker or external integration was started.

## 5. Pre-migration and post-migration comparison

The initial raw SHOW CREATE hashes differed because the local server rendered redundant `CHARACTER SET utf8mb4` text next to the same utf8mb4 collation. The guard stopped before any migration. Read-only diagnosis established:

- All 24 dump definitions exactly matched the original staging definition hashes.
- All 24 restored definitions matched the dump after removing only that redundant character-set spelling.
- Every table's row count and complete row-content hash matched exactly.
- All ten migration records matched exactly.

No actual schema change or data loss was found. The verification harness was corrected outside application source to compare those equivalent definitions, and execution resumed.

After migration, the local pre/post comparison used exact local definition hashes: all 24 original table definitions were unchanged. Every original application table's row count and content hash was unchanged. The only intended differences were a new empty operator_audit table and the eleventh _prisma_migrations record.

## 6. Migration execution results

Applied only `20261211000000_operator_audit` through the existing `npm run db:deploy` mechanism against the explicit local URL. Duration: **3,984 ms**.

- Migration count: 10 → 11; table count: 24 → 25.
- Original migration names, checksums and recorded status fields unchanged.
- All eleven checksums match repository SQL.
- No unfinished or rolled-back migration.
- New audit table initially empty.
- Verified primary key, unique operationId and seller foreign key.
- Verified the seller/time index; metadata contains five indexed-column entries across the three indexes.
- Foreign key references sellers with DELETE RESTRICT and UPDATE CASCADE.

No reset, seed, destructive migration command or Railway migration was executed. The populated upgrade on matching MySQL now closes the previous MariaDB-only compatibility gate.

## 7. Existing fixture integrity

The comparison covered all source rows, not only the ledger fixtures. The source snapshot contained three users and one session record in total; these additional source records were also preserved rather than deleted or silently ignored. The ledger's two account IDs and two category IDs were present. The recorded customer/admin acceptance-session revocation state was preserved; no session rows for those two accounts were present in the restored baseline.

Password hashes, encrypted MFA material, recovery-code records, timestamps and associated rows were compared through private row hashes without displaying values. All original rows remained byte-equivalent after the migration and after local provisioning tests. The local compatibility smoke tests did not authenticate the restored administrator with its original encryption key; that key was intentionally not exported. Full original-row preservation is established, while an original-key MFA login is not claimed by this rehearsal.

## 8. Seller provisioning regression results

Twelve checks passed against the populated, upgraded restored database:

1. Dry-run leaves every table unchanged.
2. Incorrect target is rejected.
3. Incorrect confirmation is rejected.
4. Valid execution creates one inactive business and one audit record, with no unrelated changes.
5. Duplicate operation/code execution creates no extra records.
6. Reconciliation is read-only.
7. Concurrent duplicates commit only one business/audit pair.
8. Injected audit insertion failure rolls back the business.
9. Simulated lost acknowledgement is reconciled with no automatic retry.
10. Normal inactive rejection, administrative activation service, invitation, acceptance, seller login and session revocation work.
11. Local health/categories/products HTTP reads return 200.
12. All restored baseline rows remain byte-equivalent.

These checks intentionally created three local synthetic businesses/audit pairs across independent success/concurrency/uncertainty cases, one local synthetic seller user and one revoked local seller session. They did not create Railway fixtures or alter the Railway fixture ledger. The workflow check exercises existing domain services; the full suite separately covers HTTP authorization/MFA/CSRF behavior. Three application HTTP requests were local only and consume no staging budget.

## 9. Cross-deployment reconciliation assessment

Five isolated simulations using the actual service and a fake repository passed with zero real database connections and zero writes:

- Same-build original intent reconciles successfully.
- A new runtime commit rejects old intent before querying the database.
- Changing the input commit to the new build produces an intent-fingerprint conflict.
- Re-execution with the original operation ID is rejected.
- Re-execution with a new operation ID but the same business code is rejected.

Thus the CLI currently prevents legitimate automatic historical reconciliation after a build change, but it fails closed and does not automatically repeat a create. Changing both operation ID and business code constitutes a different operation; operators must never do this to work around an uncertain result.

For this controlled staging release, documentation and operational controls are sufficient if every uncertain operation is resolved before changing builds. If a build has already changed, use a separately reviewed **read-only** procedure: verify current target/runtime independently; fetch only the matching audit and seller identity; reconstruct the original normalized input using its original schema; verify inputHash, operation ID, business code and seller ID. Preserve original input and receipts. Never modify historical audit rows or bypass current target checks.

A code change is recommended before requiring routine cross-build automated recovery, but is not necessary for same-build controlled staging execution. Proposed design: keep immutable original operation intent, including its original commit, separate from a current reconciliation target context. Reconcile would validate current runtime metadata against the latter and compare the unchanged original fingerprint against the audit. Execute/dry-run validation would remain unchanged. Tests must cover wrong current commit/target, wrong original intent, old-record compatibility, missing/conflicting records and zero writes in reconciliation. No such source modification was made; implementation would require separate approval.

## 10. Security review

No database credentials, connection URLs, dump contents, passwords, MFA secrets, tokens or recovery codes were printed. Sensitive local inputs/logs remain outside Git with restricted permissions. Backup encryption and authentication were checked before restore. The restored local volume necessarily contains the recovered database; it remains isolated and is retained for evidence, with the container stopped at completion.

Read-only Railway queries and backup extraction were the only remote activities. No staging API request, database mutation, migration, seller provisioning, new session, redeployment, settings change, DNS change, production access or Truehost access occurred. Approval references remain attribution metadata, not authenticated identity. Existing source safety controls were not weakened.

## 11. Automated validation

Full `npm run validate` passed with **509 tests across 17 files** on MySQL 8.4.13. Test execution took 169.58 seconds; the full pipeline took 222.93 seconds. Formatting, lint, strict TypeScript, Prisma generation and the production build all passed. No webhook timestamp-boundary failure occurred. The separate regression target is `cadna_m10b_regression_20261214_test`, on the independently verified local server. The restored rehearsal database is never passed to reset-based tests.

Independent lint, formatting, strict TypeScript and production build checks already passed during this verification. The populated-database checks (12) and cross-build simulations (5) are separate evidence sets and must not be added to the full-suite count as though all scenarios were unique.

## 12. Remaining risks and limitations

- Autodeploy is enabled and Wait for CI is disabled. A connected-branch push remains unsafe without explicit deployment control and approval.
- No explicit pre-deploy timeout is recorded. A lock wait can occupy the deployment queue; any timeout-setting change requires approval.
- The retained backup is a 13 December snapshot, not a continuous recovery stream. Check for intervening writes and take a fresh authorized backup immediately before release where necessary.
- Ciphertext/key are on the same host; independent retention/key custody remains an operational follow-up. Preserve the existing AUTH_ENCRYPTION_KEY in its approved secret store.
- Cross-build CLI reconciliation remains intentionally restricted; follow the same-build freeze/read-only historical procedure or obtain approval for the proposed code change.
- No remote M10B operator execution, new-image packaging verification or deployed seller/product acceptance has occurred. These remain separate release/execution gates.
- No long-term Prisma runtime stability or cross-seller staging isolation claim is made by this local rehearsal.

## 13. Exact proposed Git commit manifest

No files are staged or committed by this verification. After publication authorization, explicitly review these 19 files; preserve/exclude the existing untracked acceptance-evidence directory from the implementation commit:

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
docs/operations/M10B-pre-release-review.md
docs/operations/M10B-release-verification.md
docs/operations/M10B-release-verification-evidence.json
```

package-lock.json and all ten original migration files remain unchanged. Never stage private inputs, backup/key files, temporary harnesses or recovered database files. Proposed commit: `feat(seller): add audited operator business provisioning`. Existing PR proposal remains in seller-provisioning-review.md; update its validation paragraph with this report before publication.

## 14. Controlled deployment procedure

1. Review this evidence and explicitly authorize the next release-control action. Recheck active deployment and autodeploy immediately before publication.
2. With separate approval, disable automatic deployment on affected services and verify pending/preview triggers. Do not assume Wait for CI provides a manual approval gate. Alternatively publish only to a verified unconnected review branch after checking preview behavior.
3. Review/stage the exact manifest, scan secrets and authorize commit/push separately. No merge or PR creation is implied by this report.
4. Confirm the backup recovery point remains adequate; if staging writes occurred since capture, obtain a fresh authorized backup. Preserve original application encryption-key custody.
5. Approve an exact release commit and Railway migration together. Verify the build retains scripts/source, tsx, Prisma CLI and required dev dependencies, with Node 22 and the documented Railpack settings.
6. Trigger the approved deployment manually with autodeploy held. The existing pre-deploy `npm run db:deploy` applies the one pending migration. Do not launch competing migration commands.
7. Verify all eleven migrations, audit engine/constraints, fixture preservation, deployed commit, health and runtime logs using the approved budget and read-only checks.
8. Obtain explicit approval for the one staging business input and operator execution. Run target/stdin preflight and dry-run; create exactly once, record the receipt and resolve any uncertainty before changing builds. Use the temporary Mise PATH in the same SSH invocation.
9. Continue the previously documented 30-request/two-session acceptance plan only after execution authorization. Two API attempts and one session remain in reserve under that plan.

## 15. Rollback and recovery procedure

On migration failure, stop release and preserve private diagnostics. Inspect _prisma_migrations and actual audit DDL before any corrective action; do not reset, seed, blindly retry or mark migration resolution without matching evidence. Atomic table DDL and Prisma bookkeeping are separate concerns.

On application startup failure after successful migration, retain the audit table and records. Roll back to an approved prior application artifact after verifying its pre-deploy behavior against the current history; do not execute a down migration or delete businesses/audit events.

For data recovery, first preserve current state and obtain explicit restoration authorization. Verify the retained ciphertext checksum and GCM tag with the supplied verification utility. Restore into an independently verified **new empty local/recovery MySQL 8.4.13 database**, never an existing development or production target. Recheck tables, migration history, fixture integrity and application encryption-key availability. Only an explicitly approved cutover/restore may affect Railway. Reconcile all post-backup writes and audit events before replacing live state.

Retain the encrypted backup, separate key, manifest and recovery notes. The local named volume preserves rehearsal data while its container is stopped. No backup or restored volume was deleted by this verification.

## 16. Final release-readiness recommendation

The backup-restoration and populated MySQL migration gates are now satisfied. Local provisioning, preserved-fixture and cross-build safety evidence is recorded above; final full regression status is recorded in section 11.

**NO-GO for an immediate connected-branch push/deployment while autodeploy remains enabled.** With final validation passed, the next appropriate authorization is controlled deployment-trigger management and publication/release approval for an exact commit, with an adequate backup recovery point. This report does not authorize those actions.

Acceptance budget is unchanged: **32 staging HTTP attempts and three authentication session slots**. No existing acceptance tests were repeated remotely.
