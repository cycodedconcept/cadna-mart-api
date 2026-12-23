# Selected mail execution

Local implementation only. No live operation is authorized by this document. M12G.6C's accepted deployment does not contain this code. GitHub CI remains UNAVAILABLE, NOT PASSED.

## Interface and authorization

After a separately reviewed build, the standalone interface is:

```sh
node dist/modules/mail/mail.selected-cli.js --job-id=<UUID> --single-attempt --approval-file=/absolute/private/approval.json
```

Do not pass these flags to the normal auth worker: its existing `--once` still means a full batch plus authentication cleanup. The selected CLI rejects unknown, missing and duplicate arguments; it never falls back to the polling worker. No HTTP endpoint is added.

A trusted operator must privately create a regular, nonsymlink approval file, owned by the executing UID, mode 0600, at most 4096 bytes. Protect its parent directory as well. This is an OS-administrative trust boundary, not a new remote authorization API. Someone controlling the worker UID/database credentials is already privileged; this mechanism does not protect against a compromised operator. Approval fields are exactly:

- `jobId`: approved UUID matching the CLI.
- `recipient`: the exact privately approved mailbox.
- `category`: `welcome` only for this initial acceptance scope.
- `payloadSha256`: SHA-256 of the persisted encrypted payload, binding approval to its current bytes.
- `databaseHost`, `databasePort`, `databaseName`: exact runtime connection identity, without credentials.
- `releaseSha`: exact approved build SHA matching `RAILWAY_GIT_COMMIT_SHA`.
- `expiresAt`: UTC ISO timestamp, future and at most fifteen minutes away at reservation.
- `maximumAttempts`: integer 1.

Do not commit approval files or create them automatically from arbitrary queued jobs. Job ID/hash/recipient selection requires separate operator review of the approved business event and queue delta. Do not use real credentials/recipients for local tests. All deployment/worker/database/email authorization gates still apply.

## Eligibility and durable policy

Only fresh pending, currently available and unexpired welcome jobs with zero attempts, no prior snapshot/submission/claim/uncertainty/provider receipt and no existing controlled reservation are eligible. Recipient and encrypted-payload hash must match approval. Selection locks only the requested row; normal atomic claims and selected claims serialize. Losing claims do not fall back to other jobs.

The new nullable `controlledReservedAt` field is set in a transaction with the selected claim BEFORE delivery preparation or any provider I/O. This consumes the entire controlled allowance even if a crash occurs before sending. All subsequent selected invocations refuse the job. Updated normal claim, batch expiry and expired-lease recovery paths exclude reserved jobs. The normal worker's policy for unreserved jobs is unchanged.

Delivery reuses the existing encrypted immutable snapshot, job-derived idempotency key, provider adapter, claim fencing and bounded HTTP timeout. Native fetch adapter makes one submission with redirect rejection and no application retry loop. Controlled failures never schedule a retry. Permanent rejection is retained; timeout/network/malformed response remains ambiguous. A crash or failed receipt persistence can leave processing state: reservation remains durable and requires reconciliation, not redispatch. Exactly-once delivery is NOT claimed.

No batch call, polling, lease recovery sweep, general queue expiry, auth cleanup or webhook sweep occurs. Provider configuration/quota failures may still set the existing provider-wide safety pause; authorize that protective effect before any live use. Never clear the reservation to recover automatically.

## Results and stopping

Exit 0: acceptance persisted (not inbox delivery). Exit 2: operation ended without acceptance, with a known retained outcome. Exit 3: rejected invocation, runtime failure or reconciliation required; generic STOP output never includes raw errors. All nonzero exits mean STOP, no retry. Summaries contain job ID/state/attempt count/reservation only; no recipient, body, approval contents or secrets.

SIGINT/SIGTERM cooperatively prevent submission when observed before dispatch. An in-flight request may complete. The process disconnects Prisma and does not poll. Infrastructure must allow bounded HTTP plus DB completion and provide a reviewed kill deadline; a kill consumes the reservation and does not prove no message was sent. Provider acceptance is not delivery or inbox placement. Early webhook reconciliation remains separately scoped; never run the broad worker solely to reconcile this test.

## Migration, release and rollback

Migration `20261223000000_controlled_mail_attempt` adds one nullable DATETIME(3) column, preserves existing data and leaves normal jobs NULL. No other migration is edited. A new build/integration candidate and separately authorized migration/deployment are required. No new secret or Railway configuration is implemented here; the existing release metadata variable must be present for the CLI.

Stop and upgrade EVERY old worker before any controlled reservation can be used. Old code ignores the field and can reclaim a processing job after lease expiry. Do not roll back to an old worker while controlled reservations exist. Preserve evidence and keep workers stopped until a reviewed forward fix or explicit quarantine/recovery decision. Do not drop the column, reset state, purge jobs or restore a database automatically. Backup eligibility and post-migration column/default/record checks require a proportional separate release plan.
