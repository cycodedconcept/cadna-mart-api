# M10B controlled release preparation

Date: 14 December 2026 (Africa/Lagos). Acceptance run: `cadna-stg-20261211-774a7b83`.
This report supersedes earlier release recommendations, while preserving their historical observations. No publication or deployment is authorized by this report.

## Deployment control and owner confirmations

The project owner explicitly confirms automatic deployment is disabled for `cadna-mart-staging`, environment `production` (isolated staging), service `cadna-mart-api`, repository `cycodedconcept/cadna-mart-api`, branch `feature/railway-deployment`. This is **project-owner confirmation, not independently verified CLI evidence**. The earlier `enabled=true` observation remains historical evidence of the previous configuration.

The owner also explicitly confirms recovery-operator access to the existing application `AUTH_ENCRYPTION_KEY` and backup decryption key, and accepts the same-build reconciliation controls below. No key values were requested or recorded.

The latest successful read-only status inspection in this preparation identified active deployment `2a7a6291-0656-42a9-ae5c-98bb4961f0d8`, commit `1975a6b696d67bce733aa94f502b03a8f7532bee`. The active manifest contains build `npm run build`, start `node dist/server.js`, pre-deploy `npm run db:deploy`. The existing MySQL service and deployment remain present. Active-manifest evidence does not establish that no pending service configuration changes exist. Review pending changes before release; this preparation changed no Railway settings.

## Release integrity

Local branch and live GitHub branch both remain `feature/railway-deployment` at `1975a6b696d67bce733aa94f502b03a8f7532bee`. The Git index is unchanged. Existing deployment code/configuration, workflows, hooks, package-lock.json and the ten original migration files match HEAD. There are no hidden assume-unchanged/skip-worktree entries.

The three tracked modifications are the provisioning npm command, additive Prisma audit model/relation, and test-only audit cleanup. New application files implement strict bounded stdin, target checks, inactive-only creation and an atomic audit transaction. Existing routes, authentication, role checks and API contracts are unchanged. No new public endpoint is introduced. Tests and operator documents match that scope. The new migration only creates `operator_audit`, with a unique operation ID, seller/time index and restrictive seller foreign key.

All **eleven SQL SHA-256 checksums match the retained successful post-rehearsal migration records**, including the new migration. This independently establishes migration identity with the 3.984-second MySQL 8.4.13 rehearsal. The earlier 12 populated-database checks and five reconciliation simulations remain preserved and were not unnecessarily rerun.

There was no retained pre-validation cryptographic manifest for all uncommitted application files. Therefore exact byte-for-byte identity with the previous application validation cannot be proven from historical evidence alone. Current implementation and tests were reviewed, and fresh full validation evaluates the current candidate. A new SHA-256 manifest pins implementation/test/migration bytes for subsequent publication review. Documentation changes in this preparation do not modify application source.

The complete tracked/untracked inventory was inspected. Existing acceptance artifacts are excluded and preserved. Pattern scanning found no private keys, real tokens, credential-bearing operational URLs, backups or private operator inputs in the proposed files. URL findings were synthetic test fixtures and disposable CI credentials. `.env` remains ignored. Static scanning is not a proof against every possible secret. Infrastructure IDs and deployment SHA are intentional operator context; private credentials, recovered records and private comparison hashes remain outside Git.

## Backup integrity, freshness and recovery readiness

The existing 13 December encrypted backup remains available: 35,528 bytes, SHA-256 `9080673ea729f1a6983322b6f4a2677f935f974dc3ea5a9811c0d90781b69124`. Fresh checksum verification and AES-256-GCM authentication passed; no decrypted SQL was written to disk. The directory is mode 0700; ciphertext and separate readable key are mode 0600. Successful restoration, 24-table/all-row comparisons and migration rehearsal evidence remain retained privately and summarized in the existing release-verification documents.

Owner-confirmed recovery access closes the operator-access confirmation gate. Ciphertext and key remain on the same host; independent off-host retention is not established. Recovery from loss of that host is not claimed.

**Backup freshness is unverified.** Two read-only SSH connection attempts failed with Railway `no_ssh_key`, including an explicit attempt with the existing dedicated staging key. No new key was generated or registered. Neither attempt reached the database comparison; no staging SQL write or API request occurred. An unchanged deployment does not prove unchanged database contents.

A new backup is not yet proven necessary. Before deployment, establish a quiet window and compare current database identity, all table counts/content and schema hashes, migration records, fixture integrity and application encryption-key continuity with the retained private baseline. If material writes, DDL or key changes occurred, or freshness cannot be established sufficiently to accept the recovery point, obtain **separate approval for a new encrypted backup and its verification**. Do not create it under this preparation authorization. Account for post-backup writes explicitly before any recovery.

## Reconciliation safety

The five retained simulations establish: same-build reconciliation succeeds; a changed runtime commit rejects the original input before database access; rewriting the input commit conflicts with the stored fingerprint; reuse of the operation ID is blocked; reuse of the seller code with another operation ID is blocked. These simulations performed zero writes and no real database connections.

Cross-build automatic reconciliation is **not fixed**. The owner explicitly accepts these controls for controlled staging:

1. Freeze the build while a provisioning operation is running or uncertain.
2. Retain the original normalized input, operation ID, code, build and receipt privately.
3. Resolve ambiguity by same-build read-only reconciliation. Never retry automatically; `not-found` is not retry authorization.
4. Never change the operation ID, business code or historical intent to bypass uncertainty.
5. If a build already changed, stop provisioning. Obtain review/authorization for a read-only historical comparison against immutable original intent, audit fingerprint and seller identity. Do not alter historical rows or bypass target checks.

Under those accepted controls this limitation does not independently block Git publication or this controlled code release. Routine cross-build automated recovery would require a separately approved implementation change. Provisioning itself remains outside this authorization.

## Exact proposed release manifest

Twenty-one files are proposed. Explicitly stage only these files after publication authorization.

### 1. Application implementation (6)

```text
package.json
scripts/provision-seller.ts
src/lib/operator-target.ts
src/modules/seller/seller.provisioning.schema.ts
src/modules/seller/seller.provisioning.service.ts
src/modules/seller/seller.provisioning.repository.ts
```

### 2. Prisma schema and additive migration (2)

```text
prisma/schema.prisma
prisma/migrations/20261211000000_operator_audit/migration.sql
```

### 3. Automated tests (5)

```text
tests/integration/database.ts
tests/seller-provisioning-fixture.ts
tests/unit/seller-provisioning.test.ts
tests/unit/seller-provisioning-cli.test.ts
tests/integration/seller-provisioning.test.ts
```

### 4. Operator and milestone documentation (3)

```text
docs/operations/seller-provisioning.md
docs/operations/seller-provisioning-review.md
docs/milestones/M10B.md
```

### 5. Release-verification documentation/evidence (5)

```text
docs/operations/M10B-pre-release-review.md
docs/operations/M10B-release-verification.md
docs/operations/M10B-release-verification-evidence.json
docs/operations/M10B-controlled-release-preparation.md
docs/operations/M10B-controlled-release-evidence.json
```

### 6. Sanitized acceptance evidence (0 included)

No staging acceptance artifact is included in this release commit. The sanitized release-verification JSON files above describe local/release evidence, not new deployed acceptance. All 23 existing files under `docs/postman/railway-staging/` remain preserved byte-for-byte for a separate evidence review; their exact names and hashes are retained in the new evidence manifest. Existing fixture IDs, session revocation results and budgets must not be rewritten.

### 7. Excluded files

Exclude the complete `docs/postman/railway-staging/` directory; ignored `.env`, generated dist/node_modules/local mail/logs; all private backup/key/recovery files; disposable test configuration and private SSH/database diagnostics outside the repository. package-lock.json and all existing deployment files are unchanged and require no staging. No unrelated application modification was identified.

## GitHub and CI findings

Live GitHub inspection reports `protected=false`. The classic protection endpoint returned `Branch not protected` (404); the effective branch-rules endpoint returned `[]`. A pull request is therefore not required by current branch protection. Direct publication is permitted by those controls, subject to explicit owner authorization and repository write permissions. No merge is proposed. A PR to main/develop would include earlier branch work and requires a deliberately selected base and separate scope review.

The only active workflow is `CI`, `.github/workflows/ci.yml`. Its remote blob hash matches the local file. It runs on pushes and pull requests, with a `validate` job, Node 22, `npm ci`, Prisma migration deployment and `npm run validate`. Validation covers formatting, ESLint, strict TypeScript, Prisma generation, automated tests and production build.

CI uses a new runner-local MariaDB 10.11 service. Its migration preflight targets isolated `cadna_mart`; automated tests explicitly switch to `DATABASE_URL_TEST` ending in `_test` (`cadna_mart_test`), with the existing guard rejecting missing/unsafe targets. No deployment credentials are referenced. The preflight database lacks the `_test` suffix, but is not used by reset-based tests and is ephemeral CI infrastructure. CI does not establish MySQL-specific upgrade compatibility; the retained MySQL 8.4.13 rehearsal supplies that evidence.

No workflow contains Railway CLI, deployment API invocation, deployment hook, reusable deployment workflow or script that independently triggers Railway deployment. The Railway GitHub integration is a separate trigger, covered by the owner's manual disable confirmation. Required CI checks are not enforced by branch protection; release operators must require a successful `CI / validate` result for the **exact release SHA** before manual deployment. Do not use a green result for the baseline commit.

## Fresh local validation

Fresh `npm run validate` passed: **509 tests across 17 files**, formatting, ESLint, strict TypeScript, Prisma generation and production build. Full pipeline: 225.363 seconds; tests: 173.68 seconds. Results are recorded in `M10B-controlled-release-evidence.json`. A new loopback-only MySQL 8.4.13 container/database (`cadna_m10b_releaseprep_test`, port 33318) was independently verified by Compose project, image, binding, SELECT DATABASE(), server UUID distinct from staging and zero initial tables. It is separate from the stopped retained populated rehearsal. Tests receive only its DATABASE_URL_TEST, a distinct non-routable application URL, synthetic encryption settings and disabled dotenv-file loading. No staging credentials are used by the tests. The disposable validation container was stopped after completion; its volume and the original rehearsal volume are retained. Final documentation formatting, diff checks, candidate hashes and all 23 acceptance-artifact hashes passed after documentation updates.

## Proposed publication commands — do not execute yet

Proposed commit: `feat(seller): add audited operator business provisioning`.

After explicit publication authorization, recheck owner-confirmed autodeploy disablement, pending/preview triggers, remote branch head and the candidate hash manifest. If any head, source or migration bytes changed, stop and re-review. Load the private disposable-test environment for the pre-push validation hook; do not use a deployed URL or bypass hooks. Restart only the disposable validation container if needed.

```sh
git switch feature/railway-deployment
git fetch origin feature/railway-deployment
git rev-parse HEAD origin/feature/railway-deployment
git diff --check
git add -- \
  package.json \
  scripts/provision-seller.ts \
  src/lib/operator-target.ts \
  src/modules/seller/seller.provisioning.schema.ts \
  src/modules/seller/seller.provisioning.service.ts \
  src/modules/seller/seller.provisioning.repository.ts \
  prisma/schema.prisma \
  prisma/migrations/20261211000000_operator_audit/migration.sql \
  tests/integration/database.ts \
  tests/seller-provisioning-fixture.ts \
  tests/unit/seller-provisioning.test.ts \
  tests/unit/seller-provisioning-cli.test.ts \
  tests/integration/seller-provisioning.test.ts \
  docs/operations/seller-provisioning.md \
  docs/operations/seller-provisioning-review.md \
  docs/milestones/M10B.md \
  docs/operations/M10B-pre-release-review.md \
  docs/operations/M10B-release-verification.md \
  docs/operations/M10B-release-verification-evidence.json \
  docs/operations/M10B-controlled-release-preparation.md \
  docs/operations/M10B-controlled-release-evidence.json
git diff --cached --name-only
git diff --cached --check
git diff --cached
# Compare exactly with the 21-file manifest and complete staged secret review.
git commit -m "feat(seller): add audited operator business provisioning"
# Hooks can format staged files: review final commit and candidate hashes again.
git show --stat --oneline HEAD
git status --short
git push origin HEAD:refs/heads/feature/railway-deployment
git rev-parse HEAD
gh run list --workflow ci.yml --branch feature/railway-deployment --commit "$(git rev-parse HEAD)"
```

Both pre-push and CI run validation. After obtaining the actual run ID from that exact SHA, run `gh run watch <RUN_ID> --exit-status` and inspect `gh run view <RUN_ID>`. Require conclusion `success` for the validation job, matching `headSha`, and confirm the Railway active deployment remains the baseline. Never force-push or bypass a failed check. These are proposed commands, not executed actions. No release SHA exists until an authorized commit is created.

## Controlled manual Railway release — separate authorization

1. Close backup freshness, confirm recovery access/retention and establish a no-write/no-provisioning window. Review pending changes and confirm autodeploy remains disabled for affected services. Verify the same project/environment/API/database identities and baseline SHA.
2. Publish the exact reviewed candidate only with Git authorization; require successful CI for its resulting SHA. Separately approve Railway deployment **and the existing pre-deploy migration write** for that SHA.
3. In the target API service dashboard, select the published approved commit for manual deployment. Inspect the full source SHA before triggering; if the UI cannot pin/establish it, stop. Do not redeploy the old artifact or invoke an upload-based `railway up` as a substitute. Do not change service settings or deploy the MySQL service.
4. Confirm build `npm run build`, start `node dist/server.js`, pre-deploy `npm run db:deploy`, retained dev dependencies/Prisma CLI/tsx/source scripts and Node 22. Review packaging before operator use. Trigger once. Existing pre-deploy applies only the pending additive migration; do not run a second migration command. Any pre-deploy error blocks release. Inspect metadata locks and migration state before considering a retry; do not impose an unreviewed timeout/configuration change.
5. After success, read `_prisma_migrations`: eleven expected names/checksums, all finished, none rolled back. Verify audit DDL, primary/unique/index/foreign-key semantics and initially zero audit rows. Compare all prior fixtures and table integrity with the approved immediately pre-release baseline; preserve customer/admin IDs, both category IDs, MFA data and recorded revoked-session state privately.
6. Verify active deployment SHA and runtime identity, then script/tsx/Prisma availability through read-only SSH. Review migration/startup logs privately for failures, restarts, connection errors and secret leakage. Do not publish raw logs.
7. Under a separately approved post-deployment HTTP check, make one sequential `GET /api/v1/health`, expect 200 and connected database, count it as one attempt even on transport failure, and do not retry automatically. Reuse that check as attempt 1 of the existing 30-attempt acceptance plan if that plan is subsequently authorized; do not double-count or independently spend its reserve. Railway platform health probes are separate from the operator acceptance ledger. No login is needed for this check.
8. Stop on mismatch, unexpected failure, uncertain migration/provisioning state or changed target. Seller provisioning, activation, invitations and further acceptance remain separately gated. This report executes none of them.

## Rollback and recovery

Application fallback is baseline commit `1975a6b696d67bce733aa94f502b03a8f7532bee` / deployment `2a7a6291-0656-42a9-ae5c-98bb4961f0d8`. Preserve the approved prior artifact. If new application startup fails after migration, obtain rollback authorization and select that exact prior artifact in Railway. Review whether its pre-deploy hook will run and how it treats the already-applied newer migration; do not blindly repeat migration commands. The extra audit table is additive, but the actual rollback platform action has not been rehearsed.

**Code rollback must retain `operator_audit` and every audit/seller record.** Never run a down migration, reset, seed, delete fixture records or rewrite migration checksums to roll back code. Pause provisioning and verify restored application health/logs and database identity.

On migration failure, stop and preserve diagnostics; inspect actual DDL and Prisma bookkeeping. Successful table creation and failed migration bookkeeping require a separately reviewed resolution, never blind retry or casual `migrate resolve`.

For database recovery, first preserve current state under separate backup authorization. Verify existing ciphertext checksum/GCM authentication, retrieve keys through approved custody and restore into a new empty, independently identified MySQL 8.4.13 recovery target. The retained dump does not embed CREATE DATABASE/USE commands; still never feed it to an existing live database. Verify schema, migration history, every fixture, original application-key compatibility and all post-backup writes/audit events. Only then approve a targeted cutover/restore, including downtime and explicit recovery-point/data-loss acceptance. No automatic database restore accompanies application rollback. Same-host backup/key custody does not protect against host loss.

## Recommendation and budget

**GO for Git publication of the exact 21-file manifest, after explicit publication authorization.** Fresh validation passed and the deployment-trigger gate is satisfied by explicit owner confirmation. Recheck branch head, candidate hashes and deployment controls immediately before publication.

**NO-GO for Railway deployment now.** Backup freshness/recovery point remains unverified because SSH access failed. Close that gate, verify CI for the resulting release SHA and obtain explicit deployment/migration authorization before any manual deployment. Backup freshness remains a deployment gate regardless of test success. No commit, push, merge, Railway configuration change, deployment, remote migration, provisioning or staging API request occurred. Remaining budget: **32 HTTP attempts and three authentication session slots**.
