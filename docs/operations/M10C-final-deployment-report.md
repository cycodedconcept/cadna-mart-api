# M10C controlled Railway deployment

Deployment submitted 17 December 2026; focused verification completed 18 December 2026 (Africa/Lagos). **PASS — exact authorized staging deployment and focused verification completed.**

## Release and authorization

Owner authorized exact merged commit `2fcf322433ad1870345e9f6c6bf7236ff13d2e67` on `feature/railway-deployment`, for project `cadna-mart-staging` (`ab66d155-fe5d-4ef3-811d-06fd423504d0`), environment `production` (`88abb218-3093-43c6-8ee4-87210febdbef`) designated staging only. API service is `c69b74cf-29e7-459f-a58f-896d384f5224`; MySQL is `468f950e-7736-470b-b88d-cababb911fe5`.

New API deployment: `2d41bbc6-c5a0-4efb-9be9-eae69aa393e9`. Previous deployment: `e8c41199-efb5-4a80-8cfc-ace0941179e3`, commit `52ca5ee2a64642b8c16b78936eb0225802cd8f6c`. MySQL deployment remains `03783523-788f-467f-a399-814712d3340e`.

GitHub SHA and tree `663ffcd7727c75a98b69da329b5982f424c98455` match the validated candidate. Existing evidence remains applicable: 509 passing tests, zero full and production audit findings, local MySQL 8.4.13 compatibility and eleven unchanged migration checksums. The full suite was not repeated. GitHub CI is unavailable, not passed; the owner explicitly accepted equivalent local validation.

## Preflight and database protection

Correct project/environment/services and previous deployment were confirmed; automatic deployment was disabled. Current commands were independently verified: `npm run build`, `node dist/server.js`, health `/api/v1/health`, pre-deploy `npm run db:deploy`. Installation is `npm ci --include=dev`, pruning is disabled and Node is constrained to 22. All 22 privately fingerprinted non-platform variables and installation settings matched before/after, including the authentication key. Values and fingerprints are not published here.

MySQL persistent volume was READY at `/var/lib/mysql`, 176.652288 MB used of 500 MB. Preflight trial response reported 22 days remaining, approximately $3.5549 remaining usage credit, and no exhausted-free-plan flag. This was adequate for the bounded deployment; it is not a monthly cost forecast. No subscription or configuration changes occurred. Owner confirmed quiet windows and, on resumption, no intervening account/database changes or deployments.

Initial Codex SSH attempts returned `no_ssh_key`, blocking database verification. The owner restored manual transport and executed the existing post-acceptance verifier. Pre-deploy result at `2026-12-17T18:55:31.716Z` was PASS: 25 tables, 51 rows, eleven migrations, preserved fixtures and authentication key. This is owner-executed evidence; it is not attributed to a Codex database connection. The verifier uses completed acceptance/recovery state, not an obsolete pre-M10B-only baseline.

## One controlled deployment

Exactly one deployment submission used the existing exact-commit mechanism:

```sh
railway redeploy --project ab66d155-fe5d-4ef3-811d-06fd423504d0 --environment 88abb218-3093-43c6-8ee4-87210febdbef --service c69b74cf-29e7-459f-a58f-896d384f5224 --commit 2fcf322433ad1870345e9f6c6bf7236ff13d2e67 --yes --json
```

No dirty worktree was uploaded. Build installation succeeded with zero reported vulnerabilities; Prisma Client 6.19.3 generated successfully. Pre-deploy found eleven migrations and reported **“No pending migrations to apply.”** No manual migration invocation, reset, seed, db push, migration resolution or restore occurred. Platform healthcheck and database connection/API startup passed; the exact approved SHA became SUCCESS with one running API instance. MySQL remained online.

## Actual Linux dependency verification

The owner-executed remote probe confirmed the deployed lockfile hash equals the validated hash `293c17e4ca177055c2bc6ae61af1abc365dc7e5f9134c37b9befc95088981741` and inspected actual installed package manifests:

| Package                            | Installed                |
| ---------------------------------- | ------------------------ |
| cross-spawn                        | 7.1.2                    |
| Nested TypeScript-ESLint minimatch | 11.0.13                  |
| Effect                             | 3.22.1                   |
| Prisma CLI / Client / config       | 6.19.3 / 6.19.3 / 6.19.3 |

Linux and the actual API process executable reported **Node 22.23.5**; the verifier executable also reported 22.23.5. Earlier build metadata reported 22.24.0. These observations are deliberately distinguished: both satisfy the project's Node 22 constraint, but build metadata alone was not used as proof of the running patch version. Effect-backed Prisma configuration loading succeeded in the Linux runtime. The override remains a locally and staging-validated deviation from the upstream exact pin, not an upstream support guarantee.

## Exactly three authorized smoke requests

Routes and response structures were checked against the unchanged implementation. Requests were sequential, without retries/redirect following; gaps exceeded two seconds. Requests span the documented pause/resumption; the first was not repeated.

| Route                | HTTP | Time     | Response request ID                    | Result                            |
| -------------------- | ---- | -------- | -------------------------------------- | --------------------------------- |
| `/api/v1/health`     | 200  | 835 ms   | `fa72731f-2ec6-46ad-99e6-2d5536eedc32` | Expected JSON; database connected |
| `/api/v1/categories` | 200  | 1,675 ms | `b28051da-fd2f-41bf-8fa0-9973306c8de6` | Expected success/category array   |
| `/api/v1/products`   | 200  | 497 ms   | `dee32cc5-3bac-4a6c-9272-eb860afc541f` | Expected success/pagination shape |

Budget: **3/3 external API attempts, zero authentication sessions, zero intentional application mutations**. No additional API requests are authorized. Historical acceptance remains closed at 78/80 attempts and 5/5 sessions; its ledger was not reused or modified. Railway-managed health probes are separate.

Two temporary-verifier errors are preserved rather than hidden. The first smoke runner incorrectly required request-ID echo; existing middleware always generates a fresh UUID. Health's status, body and database checks passed, but the runner stopped on that invalid predicate. After source inspection, evidence was corrected to verify the returned identifier without retrying health. The resumed owner instruction and renewed quiet-window confirmation preceded the remaining two requests.

The remote post-deploy verifier originally returned PASS with 43 true checks and exit 0, but its local output wrapper rejected the added check name `linuxNode22` under a letters-only naming rule. The retained output was recovered locally. Only that exact check name was additionally allowed; no boolean or database check was weakened. A fresh owner execution subsequently passed end to end.

## Final database reconciliation

Fresh owner-executed reconciliation at **`2026-12-18T09:18:22.553Z`** passed all 43 checks and confirmed a stable deployment before/after the read-only snapshot:

- 25 tables, 51 rows, eleven completed migrations; all eleven SQL checksums match approved evidence.
- Schema and business records preserved; historical authentication metadata changes remain explicitly explained by the existing acceptance verifier.
- Authentication encryption key unchanged; acceptance sessions remain revoked.
- Exactly one retained synthetic product remains draft/unpublished, with its seller/image/link/specification intact.
- Installed dependencies, lockfile, Linux/Node 22 and Effect config checks pass.

No unexplained drift was detected by these checks. Snapshot provenance remains owner-executed, with private retained inputs/results; these are not independently signed forensic records. No private records, credentials or tokens are included here.

## Runtime observation and limitations

A fresh bounded observation started on 18 December after resumption. Exact window, final CPU/memory summaries and log counts are in the evidence JSON and final observation section below. No load testing occurred. Database connection-count metrics were not available through the collected CLI summaries and are not invented. Current CPU/memory summaries are not peaks or averages.

Short-window observations do not establish long-term reliability, capacity or production readiness. Windows execution remains untested. Existing tooling deprecation notices remain outside this dependency-only release. No security exception was introduced or reopened; the known dependency remediation is now deployed, subject to the scoped override limitation.

## Hosting recommendation and next action

Conditional GO for continued single-developer staging on Railway Hobby, subject to owner approval of subscription and infrastructure settings. Official [Railway pricing](https://docs.railway.com/pricing/plans) lists a $5 monthly Hobby subscription including $5 resource usage, with usage beyond the allowance billed additionally. This short run does not establish future monthly cost. No upgrade was performed.

The owner may review this report and separately authorize Hobby/subscription and infrastructure work. Production readiness still needs appropriate mail/payment/worker acceptance, monitoring, backup/recovery policy and longer reliability/capacity assessment. No rollback to the vulnerable release was performed or authorized automatically. The owner approved publication of these three sanitized closure documents. No additional deployment or infrastructure work is authorized by that administrative approval.

## Final observation and disposition

Final read-only control-plane verification confirms API SUCCESS on the approved SHA and deployment, with exactly one RUNNING instance; MySQL remains SUCCESS on its unchanged deployment. The fresh observation ran from 2026-12-18T09:17:03.015Z to 2026-12-18T09:22:51.598478+00:00 (348.58 seconds). The returned metric window itself covers approximately five minutes.

Final current summaries: API 245.488 MB memory and 0.0001286 vCPU; MySQL 379.9997 MB memory and 0.00523793 vCPU. Volume usage remains 176.652288 MB of 500 MB. The 150-line final runtime tail contains no new API startup message, reviewed Prisma/Tokio/timer/pool/unhandled-error signatures or recorded HTTP 5xx. The earlier 28-line startup/runtime snapshot contains successful migration/database/startup evidence. No restart loop was observed; the removed platform instance in deployment metadata is not counted as a running instance or independently interpreted as an application crash. Bounded logs are not proof of complete historical error absence.

Database integrity, actual installed dependencies and Linux runtime checks passed through the fresh owner-executed verifier; all three public smoke requests passed. Security remediation is deployed. No new migrations or unexplained database changes were detected. **PASS for the authorized staging scope; no production approval is implied.** The quiet window can end. Await owner authorization before Hobby/subscription/infrastructure changes. Sanitized documentation publication is approved.
