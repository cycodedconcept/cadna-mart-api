# M10C dependency remediation report

Assessment: 16 December 2026; final review: 17 December 2026. **PASS for local owner review; publication and deployment await explicit authorization.**

## Objective and repository preparation

Remediate the documented dependency advisories while preserving API behavior, Prisma 6 compatibility and the eleven existing migrations. The candidate branch is `feature/m10c-dependency-security`, based exactly on `52ca5ee2a64642b8c16b78936eb0225802cd8f6c`, in `/private/tmp/cadna-m10c-security`. The primary worktree remains on `feature/railway-deployment`; all uncommitted operational reports and private acceptance evidence remain there untouched. This temporary worktree must be retained until publication or deliberately relocated with Git worktree tooling.

GitHub read-only verification confirmed the integration branch still points at the approved SHA, reports `protected=false`, and has no effective branch rules. Existing governance supports the proposed PR target `feature/railway-deployment`; main/develop are not targets. No commit, push, PR, merge or deployment occurred. The M10C publication hold supersedes the general automatic commit/push preference.

Reviewed AGENTS.md, manifest/lockfile, schema and migration set, test setup and database guards, CI, M10/M10B milestone and deployment guidance, dependency assessment, final deployment report and final acceptance report. Historical staging evidence is context, not authorization for new access. No staging requests, authentication sessions, Railway control-plane/database calls or Truehost access occurred.

## Current advisory baseline

Fresh full and omit-dev npm audits returned valid advisory JSON with exit 1, not transport failures. The initial sandbox DNS failure was retried with network permission; it is not counted as an audit result. Final audits both returned exit 0.

| Scope    | Before affected package entries | Before unique advisories | Before severity counts    | After entries / advisories |
| -------- | ------------------------------: | -----------------------: | ------------------------- | -------------------------- |
| Full     |                               5 |                        5 | 1 critical, 3 high, 1 low | 0 / 0                      |
| Omit dev |                               3 |                        1 | 3 high                    | 0 / 0                      |

Counts describe npm package entries: `effect`, `@prisma/config` and `prisma` inherit the same Effect advisory. The five independent advisories are the three cross-spawn findings below plus Effect and minimatch. All after severity counts are zero.

| Advisory                                                                 | Affected range relevant to this tree | First patched version | npm severity |
| ------------------------------------------------------------------------ | ------------------------------------ | --------------------- | ------------ |
| [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) | cross-spawn >=7.0.0 <7.1.0           | 7.1.0                 | Critical     |
| [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) | cross-spawn >=7.0.4 <7.1.0           | 7.1.0                 | High         |
| [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f) | cross-spawn >=7.0.0 <7.1.1           | 7.1.1                 | High         |
| [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw) | Effect <=3.22.0                      | 3.22.1                | High         |
| [GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w) | minimatch >=11.0.6 <=11.0.9          | 11.0.10               | Low          |

Current GitHub advisory pages and npm registry metadata were checked, including the exact selected versions, engines and integrity values. The [cross-spawn maintainer advisory](https://github.com/moxystudio/node-cross-spawn/security/advisories/GHSA-ghv9-86vm-4v8m) labels the first finding High; the [Effect maintainer advisory](https://github.com/Effect-TS/effect/security/advisories/GHSA-7589-6fvf-x4pw) labels its finding Moderate. The higher npm/GitHub aggregate ratings above are retained; these differences are not exceptions.

## Resolution and dependency exposure

| Package / path                                                  | Before | After   | Method                                                                 |
| --------------------------------------------------------------- | ------ | ------- | ---------------------------------------------------------------------- |
| eslint 9.39.5 → cross-spawn                                     | 7.0.6  | 7.1.2   | Normal lockfile update within parent's ^7.0.6 range; no added override |
| typescript-eslint 8.72.2 → typescript-estree 8.72.2 → minimatch | 11.0.8 | 11.0.13 | Refresh within existing scoped ^11.0.1 override                        |
| prisma → @prisma/config → effect                                | 3.21.0 | 3.22.1  | Exact Effect override scoped to @prisma/config                         |
| prisma, @prisma/client, @prisma/config                          | 6.19.3 | 6.19.3  | Unchanged and aligned                                                  |
| Other minimatch instances                                       | 3.1.5  | 3.1.5   | Unchanged                                                              |

Registry enumeration shows 6.19.3 remains the latest stable Prisma 6 release; its config package pins Effect 3.21.0. A compatible official parent fix was therefore unavailable. The scoped override is a deliberate deviation from that exact upstream pin, with local compatibility evidence below; it is not a claim of upstream Prisma endorsement. Reassess when a compatible parent release supplies the fix. No Prisma downgrade or Prisma 7 upgrade was applied.

Cross-spawn and minimatch are transitive development dependencies. Prisma is declared as a development dependency but is also retained through the optional peer of production `@prisma/client`; the Effect chain appears in the omit-dev audit. Documented Railway install configuration is `npm ci --include=dev` with `RAILPACK_PRUNE_DEPS=false`, so all three root packages may be physically present in deployment. This is a repository/retained-evidence assessment; live Railway configuration was intentionally not queried.

Application/scripts have no direct cross-spawn, minimatch or Effect imports. Cross-spawn advisories describe Windows command parsing; observed macOS/Linux tooling does not establish Windows safety. Config code uses Effect schemas, without observed TemplateLiteral calls; inputs remain trusted repository configuration. No public exploit path was established, and this inspection does not prove exhaustive non-reachability. Patching addresses package exposure regardless of these observations.

## Installation and validation

Node 22.15.0 and npm 10.9.2 satisfy the supported engine. `npm update cross-spawn minimatch --package-lock-only --ignore-scripts --no-audit` resolved the candidate after adding the Effect override. `npm ci --include=dev` then completed with lifecycle scripts enabled, Prisma binaries generated and zero audit findings. `npm ls` reports a valid tree with no unresolved conflicts. No engine warnings, major upgrades, added/removed packages, integrity bypass or TLS changes occurred. Lockfile review shows exactly three package records changed, each only in version, registry tarball URL and integrity. Existing deepmerge-ts and minimatch override scopes were preserved.

`npm run validate` completed once against the final dependency candidate: formatting, ESLint, strict TypeScript, Prisma Client generation, **509 tests across 17 files**, and production build passed. Vitest duration was 216.52 seconds. This exactly matches the 509-test baseline; no tests were added, deleted, weakened or skipped. The suite covers customer/admin/MFA/seller auth, provisioning and audit records, images/products, orders/payments, transactions and errors. Documentation was subsequently formatted and checked separately; no application/test/dependency edits followed validation.

Additional focused local probes passed:

- Prisma schema validation and package-based configuration loading.
- `defineConfig`, valid TypeScript config-file loading, and rejection of an invalid schema value through `loadConfigFromFile`.
- Child-process argument round trip with spaces, quotes, backslashes, ampersands and glob characters on macOS; five positive/negative/dotfile matching cases using the affected nested minimatch.
- The same child-process and matching probes passed in a disposable Linux Node 22.24.0 container with networking disabled. Windows execution was unavailable; full Linux application deployment was not exercised.

Install notices for unsupported ESLint 9.39.5 and deprecated git-raw-commits 4.0.0 remain. They are not current audit findings; a lint framework upgrade is outside this narrow milestone. Existing Prisma package-config deprecation remains for future Prisma 7 planning.

## Local MySQL and migrations

A newly created disposable Docker MySQL server reported **8.4.13**, matching the previously verified Railway version. It used synthetic data, loopback-only access, a dedicated database ending `_test`, and ephemeral storage. Tests received only explicit local configuration through `DATABASE_URL_TEST`; no remote environment or backup was loaded.

All eleven existing migrations applied successfully; `prisma migrate status` passed. For each migration, SHA-256 of the candidate SQL equals both the approved Git release bytes and the database `_prisma_migrations.checksum`. All eleven have completed timestamps and no rollback marker. Individual hashes are in the evidence JSON. The schema, migration lock file and migration SQL are unchanged; no twelfth migration exists.

An explicit synthetic transaction committed, an intentional transaction failure rolled back without altering committed data, and the fixture was deleted. Eight concurrent queries passed with a three-connection pool. The compiled application connected, reached its listening state, accepted SIGTERM and exited zero with Prisma disconnected. No Prisma initialization errors or Tokio panics were observed in these checks. These bounded tests are not a long-duration soak or Railway/Linux application deployment test.

## API and Postman compatibility

Application source, OpenAPI definitions, API contract and all tracked Postman collections are byte-identical to the release. Offline inspection parsed seven tracked collections containing 88 requests and 93 scripts; every script compiled. The retained private staging collection was read only: 85 requests and 158 scripts parsed, with no content copied into this candidate. No Postman requests ran.

M10 seller login retains `X-CADNA-Client: web`, JSON credentials and cookie-based sessions. Customer/admin/seller session boundaries, CSRF requirements, response envelopes and seller ownership remain unchanged and covered by the existing suite. Offline parsing is not a claim of live staging acceptance.

### Proposed post-deployment smoke plan — not executed

Require a new owner authorization naming the exact deployment, environment, request budget and (if included) synthetic account/session allowance. The old 78/80 request budget and five/five lifetime session slots cannot authorize this exercise. Stop on unexpected status, security or state discrepancies; do not retry automatically.

1. `GET /api/v1/health`: expect 200, `status=ok`, `database=connected`, and the existing version field. Confirm deployed commit separately from health; health does not prove Git identity.
2. `GET /api/v1/categories`: expect 200, `success=true`, and the existing category array shape; do not require a particular live count.
3. `GET /api/v1/products?page=1`: expect 200, `success=true`, and the existing paginated product shape; do not assume fixture visibility.
4. Only if separately authorized: one existing synthetic customer login using JSON, `X-CADNA-Client: web` and the cookie jar; session read; logout with the established CSRF token/header. Expect 200 success envelopes, CUSTOMER identity and cookie clearing on logout. Reserve cleanup in the new authorization before login.

Proposed budget: three public requests; optional customer workflow adds three requests and one new session, with any contingency budget approved separately. No signup, password recovery, MFA changes, provisioning, product writes or payment calls are part of this smoke plan. Keep credential/cookie/CSRF values out of reports.

## Files, security review and recovery

Changed files: `package.json`, `package-lock.json`, `AGENTS.md`, `docs/milestones/M10C.md`, this report and `docs/operations/M10C-dependency-remediation-evidence.json`. No feature, application, test, schema, API or CI changes. `git diff --check` and the final documentation formatting check pass.

There is no dedicated secret-scanning script or CI job in this repository, and no installed gitleaks executable. Changed files received scoped credential/private-key/token pattern screening and manual review; this is not a comprehensive historical secret audit. No credentials, database URLs, tokens or private acceptance fixtures are included. Raw local validation files remain outside the candidate repository.

No known audited advisories remain and no security exceptions were added. Remaining limitations are the upstream Effect pin deviation, unavailable Windows execution, bounded platform/runtime coverage and the existing tooling deprecations. A clean audit does not establish overall application security. Refresh audits if publication/deployment is delayed.

No database rollback is needed for this change. Before any later release, retain the reviewed lockfile and baseline release identification. Reverting the dependency-only candidate would restore known vulnerable packages and requires a new security disposition; do not silently restore the closed staging exception. Use a reviewed forward fix where possible. Actual deployment/backup/rollback execution remains a separate authorization.

## Proposed publication

Commit: `fix(security): remediate backend dependency vulnerabilities`

PR source: `feature/m10c-dependency-security`; target: `feature/railway-deployment`.

Proposed PR description:

> The deployed dependency baseline contained five unique advisories across cross-spawn, Effect and minimatch. Refresh cross-spawn to 7.1.2 and nested minimatch to 11.0.13, and scope Effect 3.22.1 to @prisma/config while retaining aligned Prisma 6.19.3 CLI/Client. Full and production audits now report zero findings; API contracts and all eleven migrations are unchanged.
>
> Validation: clean npm ci; npm run validate with 509 tests in 17 files; Prisma config/schema/generation checks; disposable MySQL 8.4.13 migration checksums, transactions, pooling and startup/shutdown. Windows execution and a full Linux deployment were not tested. The Effect override departs from the upstream exact pin and should be reassessed when a compatible fixed parent release exists. No staging requests or deployment occurred. See the M10C report and sanitized evidence for limitations and the separately authorized smoke plan.

Recommendation: approve this local candidate for publication review. Owner approval is still required before commit/push/PR creation. Deployment requires separate controlled authorization and validation of the published exact SHA; local PASS is not deployment authorization or a claim of GitHub CI success.
