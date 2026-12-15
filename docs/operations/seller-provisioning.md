# Seller business provisioning

Status: implementation prepared for review. No Railway provisioning or deployment has been performed. This operator command is not a public API or startup hook.

## Scope and approval

`npm run seller:provision` creates exactly one **inactive** Seller and one durable OperatorAudit event in a single transaction. It never seeds, creates a user or invitation, activates a business, changes an existing business, starts a worker, sends email or applies migrations.

The initial command permits only loopback `_test` databases in test mode and the reviewed `cadna-mart-staging` Railway project/environment/API service identifiers in `src/lib/operator-target.ts`. Expanding this allowlist or enabling production requires a separate review. Railway's environment label `production` is not evidence of a production business database.

Execution requires a trusted deployment operator and a recorded approval. `operatorReference` must reference that authenticated operator's access/execution record; it is attribution metadata, not an authentication credential. A string supplied on stdin cannot establish operator authority. Deployment access and the external approval trail are the authorization boundary. Use the least-privileged database role that supports required reads and seller/audit inserts; the command neither grants privileges nor enforces audit immutability against a database administrator.

## Secure input

Prepare the JSON in a private local file (directory mode 0700, file mode 0600). Use a private editor or approved secret handling tool; do not paste sensitive business data into shell arguments or commit input files. No account password or invitation token is accepted. The command reads at most 32768 UTF-8 bytes and waits at most 30 seconds for stdin. Unknown fields and modes are rejected.

Synthetic example (replace target placeholders with independently verified identifiers):

```json
{
  "operationId": "11111111-1111-4111-8111-111111111111",
  "approvalReference": "CHANGE-EXAMPLE-001",
  "operatorReference": "access-record-EXAMPLE-001",
  "reason": "approved-isolated-staging-business",
  "target": {
    "kind": "railway-staging",
    "databaseHost": "mysql.railway.internal",
    "databasePort": 3306,
    "databaseName": "railway",
    "projectId": "ab66d155-fe5d-4ef3-811d-06fd423504d0",
    "environmentId": "88abb218-3093-43c6-8ee4-87210febdbef",
    "serviceId": "c69b74cf-29e7-459f-a58f-896d384f5224",
    "commitSha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  },
  "seller": {
    "code": "staging-example-business",
    "name": "Example Staging Business",
    "pickupAddress": "1 Example Street",
    "city": "Lagos",
    "state": "Lagos",
    "instructions": "Synthetic staging business",
    "active": false,
    "commissionBps": 0,
    "pricingMode": "included"
  },
  "confirmation": "CREATE INACTIVE SELLER staging-example-business"
}
```

No commercial defaults are assumed. Commission is integer basis points in 0–10000; pricing mode is `included` or `markup`. Code is a lowercase hyphen-separated slug of at most 80 characters. Name/address/city/state/instructions reuse existing seller field limits. Reference fields are at most 160 characters and contain only letters, digits, `.`, `_`, `:`, `/` and `-`. They must not contain credentials or personal data.

The target host, port and database must match the runtime URL. Only connection_limit, pool_timeout and connect_timeout URL options are accepted, preventing socket/other endpoint overrides. Database identity is also checked inside the transaction. Railway metadata and deployed commit must match the input and allowlist. Required runtime variables must exist before dotenv loads. Other application configuration is validated through the existing env module; configuration errors do not echo values.

## Modes and outcomes

```sh
npm run seller:provision -- --dry-run < seller-provision.private.json
npm run seller:provision -- --execute < seller-provision.private.json
npm run seller:provision -- --reconcile < seller-provision.private.json
```

Default mode is dry-run. Dry-run checks the current target and duplicate state but does not reserve a code. Execute additionally requires the exact `CREATE INACTIVE SELLER <code>` confirmation. The same operation ID cannot create multiple businesses. Database uniqueness resolves concurrent duplicate-code attempts; existing records are never updated or silently reused.

Successful receipts include status, operation ID and, when applicable, seller ID/code. Errors are fixed codes, never raw Prisma errors. Exit zero means the requested mode completed; inspect `status` to distinguish dry-run, creation, recorded reconciliation and not-found reconciliation. Nonzero means investigation is required. A disconnect failure can accompany an already printed success receipt; do not retry creation.

`OUTCOME_UNKNOWN` conservatively covers failures after a write was attempted, including lost commit acknowledgement. Do not retry automatically. Run read-only reconciliation with the original, normalized intent on the approved build/target. `recorded` means the stored operation fingerprint and seller identity match; `not-found` is not permission for an automatic retry. If an earlier process may still be running, stop and establish its final state first. `RECONCILIATION_CONFLICT` requires operator investigation. After a deployment changes the runtime commit, reconciliation of old input needs an explicitly reviewed procedure; do not change input history to force a match.

Other errors include INPUT_INVALID, INPUT_TOO_LARGE, INPUT_TIMEOUT, CONFIGURATION_INVALID, TARGET_MISMATCH, CONFIRMATION_REQUIRED, SELLER_CODE_EXISTS, OPERATION_ALREADY_RECORDED, DUPLICATE_CONFLICT and PROVISIONING_FAILED. Retain sanitized receipts and failure codes in the operational execution trail. Avoid redirecting full CLI environment or raw stdin into logs.

## Normal activation and ownership

A newly provisioned business has no managers. A SUPER_ADMIN or OPERATIONS_LEAD must sign in with normal MFA, review the business and activate it through the existing protected `PUT /admin/sellers/:id` route with browser/CSRF controls. Then issue the ordinary seller invitation; the seller accepts it and signs in normally. Existing invitation issuance/acceptance rejects inactive or missing businesses. No direct user creation or ownership override is provided. Multiple invited managers may belong to one business, as allowed by the current model.

## Local testing

Use a newly created disposable local MariaDB container with a database name ending `_test`, bound only to loopback. Independently verify container identity, port mapping and `SELECT DATABASE()` before testing. Export its URL only through a private test environment as DATABASE_URL_TEST; never use a Railway or production URL. Set DATABASE_URL to a distinct non-routable placeholder for the test safety comparison. Test setup then routes Prisma exclusively to DATABASE_URL_TEST. For CLI local tests use `kind: local-test`, the verified host/port/database, NODE_ENV=test and an explicit synthetic 40-character commit identifier. This local build identifier is attribution only; unlike Railway it is not verified against deployment metadata.

Run `npm run validate` in this isolated environment. Integration setup applies migrations and resets only the disposable test database. Tests cover provisioning, dry-run/reconciliation, duplicates, concurrency, rollback, input/configuration failures and compatibility with activation, invitations, acceptance, login and suspension. The new audit table is cleared before sellers in test-only reset code. Never use these test helpers against deployed databases.

## Railway execution — separate approval required

Before any future execution, review and approve the code release, additive audit migration, staging fixture and operational access. Verify backup/recovery arrangements and deployment identity. The old ten-migration acceptance evidence remains historical; a new deployment must verify eleven migrations including operator_audit.

The command follows admin:create conventions: scripts are not compiled by the current build, so deployed files must retain scripts/provision-seller.ts, its source imports, tsx and Prisma dependencies. Verify these before execution. Do not put provisioning into startup, pre-deploy or seed commands.

Using an authenticated, explicitly targeted Railway SSH connection, include this remote shell fragment in the **same invocation** as the command:

```sh
export PATH="/mise/installs/node/22/bin:$PATH"
cd /app
npm run seller:provision -- --dry-run
```

Redirect the private local input into that SSH invocation only after separately verifying stdin forwarding and target identity; do not upload it into the container. After reviewing the dry-run receipt and confirming execution approval, use the same invocation pattern with `--execute`. No permanent PATH or Railway variable changes are required. A successful dry-run is not authorization to execute.

## Audit, deployment and rollback

The additive operator_audit migration stores operation ID, seller relationship, fixed action, approval/operator references, reason, build ID, normalized-intent SHA-256 fingerprint and database timestamp. Seller and audit insert commit together or roll back together. No business-address payload, password or token is stored in the audit table. Fingerprints are integrity/reconciliation data, not encryption or protection against database administrators.

Apply the reviewed migration only in a separately authorized release. There is no automatic migration invocation in this CLI. If rolling back application code, keep the additive table and its audit records. Do not delete sellers or audit history to undo an operational mistake; review the existing suspension workflow and its effects under separate authorization. No destructive down migration is supplied.
