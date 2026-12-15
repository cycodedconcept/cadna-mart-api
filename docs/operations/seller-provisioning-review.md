# M10B security and release review

Implementation date: 13 December 2026. Scope: trusted operator provisioning only. Deployment, Railway fixture creation, migration execution on Railway and Git publication remain separately authorized actions.

## Security review

- Configuration: existing validated env/Prisma infrastructure; Railway-required variables checked before dotenv import. No alternate command-line database URL.
- Target: fixed approved Railway project/environment/service allowlist, exact deployed commit, private hostname, explicit port/database and in-transaction DATABASE() check. Local tests require loopback, test mode, matching DATABASE_URL_TEST and `_test` suffix. Neither mechanism proves an external approval; infrastructure access remains the trust boundary.
- Input: strict Zod schemas, existing seller field limits, bounded UTF-8 stdin, timeout, no unrecognized fields/flags. Explicit commercial values; inactive-only creation.
- Authority: no public endpoint or alternate login. Operator reference is attribution, never an authorization credential. Subsequent activation and invitation remain in existing MFA/role/CSRF-protected administrative routes.
- Atomicity: one seller plus one audit record, unique code and operation ID, restrictive seller foreign key. No upsert, retry loop, seed or unrelated writes.
- Uncertainty: write-attempt failures conservatively return OUTCOME_UNKNOWN. Reconciliation is read-only and matches the normalized intent fingerprint and seller identity. A running/uncertain prior operation must be resolved before any retry.
- Privacy: fixed error codes and minimal success receipts; no stdin, URL, raw exception, password or invitation token in output. Audit excludes business-address payload. Input fingerprints are not encryption. Approval/operator references must contain no sensitive data.
- Audit limitation: application-level atomic storage is not tamper-proof storage. Database administrators can alter records. Enforce retention and restricted access operationally; preserve the authenticated external execution trail.
- Packaging: explicit CLI only; no server/worker imports. tsx and source script files must remain available in the deployment, following admin:create conventions.
- Compatibility: no Seller columns, API contracts, authentication policies or commercial defaults changed. Existing tests clear the new audit table before seller cleanup only in disposable test databases.

## Proposed commit

`feat(seller): add audited operator business provisioning`

## Proposed pull request

Title: Add inactive seller-business provisioning with atomic operator audit

Seller invitation acceptance requires an existing active business, but business creation previously depended on the broad seed. Add an explicit stdin-only operator command that creates one inactive business and its audit record transactionally. Administrators continue to approve activation and issue invitations through the existing protected workflow.

The command supports dry-run and read-only reconciliation, verifies the approved runtime/database target, rejects duplicate codes/operation IDs and emits sanitized results. A new additive operator_audit migration supplies durable atomic attribution. Fresh full validation passed 509 tests across 17 files, formatting, lint, strict TypeScript and production build on an independently verified disposable MySQL 8.4.13 database. The populated upgrade rehearsal and all eleven migration checksums are preserved. See [controlled release preparation](M10B-controlled-release-preparation.md) for the exact manifest, owner-confirmed controls and remaining backup-freshness deployment gate.

Deployment requires separate approval for the additive migration, code release and any staging provisioning. No Railway execution is part of this change.

## Release and rollback checklist

1. Review implementation, audit migration, schema compatibility, test results and operator runbook.
2. Approve Git publication separately; no commit or pull request has been created by this work.
3. Approve migration and deployment separately, with the normal backup/recovery review. Do not bypass the current acceptance gate.
4. Verify the deployed script, tsx/Prisma availability, commit and infrastructure identity. Review the operator access trail and exact business input.
5. After separately approved migration application, confirm migration history and audit-table availability through read-only inspection. The historical ten-migration evidence remains unchanged.
6. Run only the approved dry-run first, then separately approved creation. Record the sanitized receipt and new business ID in the existing acceptance ledger without changing previous evidence.
7. Obtain/confirm approval for normal administrator activation, invitation and seller acceptance before consuming the remaining API/session budget.
8. For code rollback, redeploy the previously approved version while retaining the additive audit table and records. Do not issue a destructive down migration or delete fixtures. Use separately approved normal suspension for a business that must be disabled.

Remaining staging API budget at implementation: 32 attempts, three session slots. This implementation consumes none of them.
