# Independent MySQL backup and recovery on Railway Hobby

M11 preparation, 18 December 2026. **Locally tested; one separately authorized remote capture completed on 18 December 2026. Scheduling, retention deletion and external transfer remain disabled. This document does not authorize another capture.** The owner reports Hobby is active and native backup scheduling/PITR requires Pro; this procedure does not change the subscription or Railway configuration.

## Reuse and scope

M10B successfully captured and restored a MySQL 8.4.13 logical dump with `--single-transaction --quick --hex-blob --no-tablespaces --set-gtid-purged=OFF --routines --events --triggers --skip-comments`. Credentials stayed out of command arguments and SQL never went to a plaintext file. Its `STGBKP01` format contains an eight-byte header, random 12-byte nonce, AES-256-GCM ciphertext and 16-byte tag; the header is authenticated as AAD. SHA-256 verified ciphertext integrity before authentication and restore.

Reviewed the retained M10B `verify-backup.mjs`, private `verification-private/restore.mjs`, and release-verification/recovery reports. The original capture script is no longer present. M11 extracts their envelope/authentication and empty disposable-target guard patterns into `scripts/backup/core.ts`, rather than replacing the encryption format or introducing a backup service/dependency. Existing backups, keys and private evidence were not altered or deleted.

M11 adds a version-2 manifest authenticated with HMAC-SHA-256 using an HKDF-derived domain-separated key. This binds capture timestamp, source database identity/version, file checksum/size, key identifier and deployment identity to the encryption key. The old M10B envelope authenticated its header, **not every external manifest field**. New captures remain envelope-compatible, but the M11 reader requires the authenticated v2 manifest; use the preserved M10B verifier/restore procedure for old manifests. Never edit an old manifest to pretend it is v2.

The backup is application schema/data, routines, events and triggers—not MySQL system users, Railway configuration, secret storage or binary logs. Current safeguards reject views/non-InnoDB objects rather than silently weakening consistency. Review object/privilege support if the schema later changes.

## Files and commands

- `scripts/backup/cli.ts`: create, verify, review retention candidates, and restore into a local disposable container only.
- `scripts/backup/core.ts`: shared encryption, manifest authentication, target and permission guards.
- `scripts/backup/scheduled.ts`: optional daily time gate; no scheduler installation.
- `scripts/backup/config.example.json`: copy outside Git and fill private identity/path values.
- `scripts/backup/launchd.example.plist`: disabled template; replace paths before owner-approved installation.
- `scripts/backup/local-check.ts`: explicit local-only synthetic rehearsal, outside the application regression suite.

Use supported Node 22 and existing `tsx`/`zod` dependencies. No package or lockfile change is required. Commands below run from the reviewed stable repository checkout. During M11 preparation that checkout is `/private/tmp/cadna-m11-backup`; do not enable a long-lived scheduler against a temporary worktree.

## One-time private setup (owner, after review)

1. Copy the example to `/Users/mac/.config/cadna-backup/staging.json`; use a mode-0700 directory and mode-0600 file. No secret belongs in the repository. Configure absolute paths to Railway, SSH identity, destination and the existing 32-byte backup key. The example intentionally contains unusable database/UUID placeholders.
2. Set `database` and `expectedServerUuid` from the retained private M10B identity/manifest or separately authorized current identity verification. Do not infer identity merely from a generic database name. Do not change the pinned staging project/environment/MySQL service identifiers. Environment label `production` refers only to the designated staging project.
3. Reuse the existing backup key only after confirming its escrow and recovery access. The retained path is `/Users/mac/.codex/backups/cadna-mart/M10B-20261213/keys/backup.key`. It must be a regular, owner-readable-only 32-byte file outside the backup destination and repository. Do not print it, paste it into chat or put it in the scheduler configuration. New nonce generation occurs for every capture; key rotation is a separate custody decision.
4. Choose an owner-only destination outside Railway and outside any Git checkout, for example `/Users/mac/Backups/cadna-mart/encrypted` or a mounted encrypted external disk. Existing directories must be mode 0700. Ensure enough space for the configured maximum plus retained captures. No silent fallback to another disk is provided.
5. Independently escrow the unchanged application `AUTH_ENCRYPTION_KEY`: restored MFA/encrypted mail data may be unusable without it. Backup encryption key and application encryption key are different secrets. Store recovery instructions and both keys separately from backup media, with tested owner access.
6. Confirm Railway CLI login and the existing SSH key/agent work from the same execution environment that will run the command. No key generation or transport repair is automated.

Private keys on the same Mac as ciphertext do not protect against host loss. FileVault/encrypted external storage reduces at-rest exposure, but RAM/swap, privileged processes and a compromised logged-in host remain risks. The tool keeps decrypted SQL in bounded memory, clears its final SQL buffer, and never deliberately writes plaintext SQL files; JavaScript/runtime copies and OS swap are not guaranteed erased.

## Exact minimal owner backup command

After explicit fresh-backup authorization, private setup and a quiet DDL/deployment window, run from the reviewed checkout:

```sh
CADNA_BACKUP_AUTHORIZED=yes node --import tsx scripts/backup/cli.ts create /Users/mac/.config/cadna-backup/staging.json --quiet-window-confirmed
```

The owner executed this once successfully on 18 December 2026; any further capture requires new authorization. Expected sanitized output is `{"status":"PASS","backupId":"...","encrypted":true,"verified":true}`. Any FAIL is a stop; never automatically retry uncertain captures. Raw CLI/SQL errors are suppressed to prevent secret/data disclosure. Diagnose transport separately using approved owner procedures.

The create command verifies the exact staging project/environment/MySQL service, one successful active deployment and one running instance; pins SSH to that instance; checks database name, expected server UUID, MySQL 8.4 and all-InnoDB tables; streams mysqldump stdout directly into AES-256-GCM; requires successful child exit and nonempty bounded output; then rechecks identity/deployment. It writes an exclusive timestamp/random-ID directory and verifies SHA-256, authenticated metadata and the GCM tag. Credentials are read only by a short-lived remote shell from the existing MySQL container environment; no public DB endpoint or password argv is used. No remote software is installed or backup file written.

`--single-transaction` supplies a consistent snapshot for InnoDB. It does **not** protect concurrent DDL, deployment, table-engine changes or nontransactional objects. Coordinate no DDL/deployment during the dump; a full write quiet window is preferable when comparing business-record hashes. Routine DML can otherwise continue under InnoDB snapshot semantics. Metadata before/after checks do not independently prove no intervening DDL. See the [MySQL 8.4 mysqldump manual](https://dev.mysql.com/doc/refman/8.4/en/mysqldump.html).

Limits default to 256 MiB plaintext and ten minutes, with a schema maximum of 512 MiB / one hour. Restore and verification authenticate a bounded buffer before handing SQL to MySQL; monitor memory and redesign for larger data rather than raising limits casually. Partial/failed captures remain for owner review and are not successful recovery points. An exclusive `.backup.lock` prevents concurrent writers; after an abnormal kill, inspect that no process is active before manually removing a stale lock. No lock is silently stolen. No backup/partial deletion exists.

## Verification and recovery

After obtaining the backup ID, verify again before transfer or recovery:

```sh
node --import tsx scripts/backup/cli.ts verify /Users/mac/.config/cadna-backup/staging.json /Users/mac/Backups/cadna-mart/encrypted/BACKUP_ID
```

Retain the ciphertext and authenticated `manifest.json` together. Both contain potentially sensitive operational metadata and stay outside Git; output never includes rows or keys. SHA-256 detects accidental corruption; the keyed manifest MAC and GCM tag provide authenticity. They do not prevent an attacker deleting backups or replaying a whole older valid backup. Keep an independent trusted inventory of expected IDs/timestamps and reconcile the chosen recovery point.

Restore only after separate approval to a newly created, empty MySQL 8.4.13 container with:

- A local Unix Docker socket/context, never a remote Docker host.
- Container name `cadna-m11-...`, image exactly `mysql:8.4.13`, label `cadna.backup.disposable=true`, and `network_mode: none`.
- An empty database ending `_test`, a different server UUID from the source, and no published ports. Configure a synthetic local root password through private Compose configuration; do not reuse Railway credentials.
- No application, workers, SMTP, payment services or outbound network attached. Real restored data remains sensitive even in a disposable environment.

```sh
node --import tsx scripts/backup/cli.ts restore-local /Users/mac/.config/cadna-backup/staging.json /Users/mac/Backups/cadna-mart/encrypted/BACKUP_ID cadna-m11-recovery cadna_recovery_test /usr/local/bin/docker
```

Adjust the absolute Docker executable for the Mac. The guard authenticates the entire input before sending SQL, rejects database-selection statements, checks an empty isolated target and confirms restored table count. It never resets or overwrites an occupied target. Restored SQL is trusted only to the extent the backup key/source are trusted; these guards are not a SQL sandbox.

A successful import/table count is necessary but insufficient for recovery approval. Compare schema/indexes/constraints, all migration checksums/completion states, per-table row counts and private content hashes, plus relevant fixtures, using the existing read-only reconciliation procedure. For an M10C-era snapshot there should be eleven unchanged migration records; future legitimate migrations require updated expectations. Inspect routines/events/triggers, binary/image fields and encoding. Do not start the application with real integrations to test restoration. Test key availability separately, without logging secrets. Actual Railway recovery/cutover needs fresh authorization and an explicit decision about all writes since the selected snapshot; no active-database restore command is supplied.

## Optional daily schedule — prepared, not enabled

Target: **02:00 Africa/Lagos (01:00 UTC)**. Proposed Mac LaunchAgent template wakes the wrapper every five minutes. The wrapper evaluates the time in `Africa/Lagos` explicitly (independent of Mac timezone), admits the first invocation in the 02:00–02:59 window, and records an exclusive daily attempt marker before starting. This provides a best-effort 02:00 run with up to five-minute delay; it is not an exact real-time guarantee. Failed attempts are not retried automatically. Missed windows are not silently backfilled.

After separate schedule approval: use a stable checkout and absolute Node path, privately prepare the destination, replace template placeholders, review the no-DDL policy, and install the plist under the owner's LaunchAgents. The template is not loaded by M11. Pre-create the two log files with mode 0600; logs contain only sanitized success IDs or generic failure codes. Do not use a system-wide root daemon. SSH agent/login availability must be tested under launchd, not assumed from an interactive terminal; never embed credentials or weaken key protections for unattended operation. A logged-out, sleeping, powered-off, offline Mac or unmounted destination can miss the backup. Keep it available for the window, monitor daily success markers, alert through an owner-approved channel if no successful capture is newer than 26 hours, and perform periodic restore drills. No notification service is provisioned.

Alternative always-on Linux runner: `0 1 * * *` on a UTC-configured scheduler invokes the same wrapper. Provisioning that host, installing credentials and enabling the job need separate approval/cost review. Never assume `TZ`/`CRON_TZ` support in macOS cron.

## Retention — review only

Proposed policy: keep the newest successful authenticated capture for each of **seven distinct Lagos calendar days**, plus the newest capture for each of **four distinct Monday-based Lagos weeks**. Keep the union (up to eleven distinct captures; daily/weekly overlap may reduce it). Missing days/weeks are gaps, not a promise of continuous history. Preserve any protected recovery points separately.

```sh
node --import tsx scripts/backup/cli.ts retention-plan /Users/mac/.config/cadna-backup/staging.json
```

Configuration fixes `daily=7`, `weekly=4`, `deleteEnabled=false`. Output lists keep IDs, candidates for owner review and unknown/unverifiable directories to preserve. Every candidate is authenticated before classification. **No delete implementation exists.** Existing M10B backups live separately and remain untouched. Retention review does not delete partials, stale locks, failed-attempt markers or old-key captures. Before separately approved deletion, verify an independent recoverable copy and key custody, legal/audit needs, immutable holds and the exact candidate manifest. No cloud lifecycle deletion policy is enabled.

## Storage and cost

Recommended first stage: encrypted local destination plus an independently stored encrypted copy on owner-controlled external media, and separately escrowed keys. Existing Mac/disk tooling adds no subscription; storage hardware, power and Railway egress may still cost money. Capacity before compression is approximately eleven times dump size under the proposed policy, plus temporary captures and existing protected backups; because deletion is disabled, actual storage grows until an approved retention action.

Optional external plan, **not implemented or executed**: create a private object-storage bucket only after owner approval; use TLS and a narrowly scoped upload credential with no delete permission; upload only ciphertext and manifest using unique immutable object keys; verify the remote checksum/size by a separately authorized download and GCM verification. Keep keys out of the bucket and CI logs. Consider object locking/versioning where supported, but validate its cost and deletion semantics before enabling. Never use public links or `sync --delete`. A cloud copy does not replace restore testing.

For scale/cost planning, Cloudflare R2 Standard's published free tier includes 10 GB-month and operation allowances. Its pricing notice transitions Standard storage from $0.015 to $0.0185/GB-month (new subscriptions from 1 January 2027; existing subscriptions from 15 March 2027); operation charges may apply beyond allowances. Eleven 100 MiB snapshots are approximately 1.1 GiB before protected history and could fit the storage allowance; this is not a billing guarantee and no account/service was created. Verify eligibility and current pricing at approval time: [official R2 pricing](https://developers.cloudflare.com/r2/pricing/). Railway transfer costs are separate. No paid subscription, transfer or native backup change occurred.

## Limits and operational ownership

This is logical snapshot recovery, **not point-in-time recovery**. No binary-log archive is collected; data after the last usable capture is absent. Best-case daily recovery-point objective is roughly 24 hours, potentially much worse after missed runs; recovery time depends on data size, credentials, download and restore/reconciliation. Snapshot timestamps bound capture start, not an exact transaction commit position. Mac/SSH reliability, independent external storage and encryption/application-key recovery must be addressed before treating this as disaster recovery.

Remote capture was untested during preparation; the first separately approved M11 capture subsequently passed on 18 December 2026 (see M11 milestone). The owner-tested M10B transport pattern is reused; current Railway CLI/MySQL privileges may still fail and require separate review. No test claims current remote freshness or production readiness. No automatic deletion, schedule, remote restore, deployment or Git publication is authorized by these files.

## First capture record

The separately authorized owner-executed capture `20261218124802749-f5683f76e538` started at 2026-12-18T12:48:02.749Z and produced 40,104 encrypted bytes. Local SHA-256, manifest HMAC and GCM verification passed. It is stored under `~/Backups/cadna-mart/encrypted/` outside Git and Railway. See [M11](../milestones/M11.md) for the sanitized result and limits. The exact capture subsequently passed the isolated restoration drill recorded below; no automatic repeat/schedule is enabled.

## Actual-backup restoration drill — 18 December 2026

The owner authorized one local drill of `20261218124802749-f5683f76e538`. SHA-256, manifest HMAC and AES-256-GCM authentication passed before restore. Existing guarded restoration loaded an empty MySQL 8.4.13 `_test` database in **1,077 ms**; Docker used a local Unix socket, exact image, disposable label, different source/target UUIDs and `network_mode: none` with no published ports (stricter than loopback-only). No Railway connection occurred.

Result at 2026-12-18T13:10:18.583Z: **PASS**, 25 tables / 51 rows / eleven complete, non-rolled-back migrations. All migration checksums matched retained approved migration evidence. Every restored INSERT statement matched the authenticated SQL, and table definitions including constraints/indexes matched. Full re-dump comparison matched after removing only redundant `CHARACTER SET utf8mb4` immediately before `COLLATE utf8mb4_`; raw bytes did not match before that documented normalization. No data-value normalization was applied. This supports full logical dump equivalence, not equivalence to a newly queried remote database.

Queries using retained private acceptance identifiers confirmed the expected product is draft/unpublished and the identified acceptance account sessions are absent. No private IDs/rows were printed. Original ciphertext, manifest and key hashes were unchanged. No plaintext SQL file was created; decryption/import/comparison used memory. The disposable environment and tmpfs data were removed after verification. Memory/swap erasure and original-key application login are not claimed. No active Railway restoration, mutation or application login occurred.

## Durable scheduling preparation (not enabled)

A standalone compiled bundle is prepared at `/Users/mac/.local/share/cadna-backup/m11-v1/`, with its existing Zod dependency copied locally and a SHA-256 file inventory. Its local `verify` command passed against the actual backup. The private prepared plist is `/Users/mac/.config/cadna-backup/com.cadna.mysql-backup.plist`; plist syntax passed. It invokes `/usr/local/bin/node`, the durable `scheduled.js`, and the existing private staging config. No `/private/tmp` path or dependency symlink is needed. Before activation, preserve this reviewed bundle, verify Node remains version 22, confirm the mounted destination/keys and test SSH availability under the user's LaunchAgent session. CLI login, key/agent availability and future executable updates remain external prerequisites.

Intended daily window: **02:00 Africa/Lagos**, normally within five minutes of 02:00. `StartInterval=300` invokes the explicit Lagos-time gate. Mac sleep/shutdown, logout, network loss or unavailable SSH may cause a missed run; there is no automatic retry after a recorded failed daily attempt. No durable notification service is enabled. Review daily success markers and alert on missing success beyond 26 hours using a separately approved mechanism.

Activation is currently **blocked**, despite owner authorization: see the administrative review below. Only after the quiet-window mechanism is resolved and the durable bundle rebuilt and reviewed, these are the exact Mac-terminal registration commands (not executed):

```sh
mkdir -p "$HOME/Library/LaunchAgents"
install -m 600 "$HOME/.config/cadna-backup/com.cadna.mysql-backup.plist" "$HOME/Library/LaunchAgents/com.cadna.mysql-backup.plist"
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.cadna.mysql-backup.plist"
launchctl print "gui/$(id -u)/com.cadna.mysql-backup"
```

Do not use `kickstart` to force an unapproved capture. Disable with:

```sh
launchctl bootout "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.cadna.mysql-backup.plist"
mv "$HOME/Library/LaunchAgents/com.cadna.mysql-backup.plist" "$HOME/.config/cadna-backup/com.cadna.mysql-backup.disabled.plist"
```

Moving the plist prevents automatic loading on a later login and preserves it for review. Check that the disabled destination does not already exist before moving; never overwrite a retained configuration blindly. Neither command deletes backups. After a missed/failed attempt, do not erase its marker or rerun without approval. Retention remains review-only, cloud uploads remain disabled, and no PITR is supplied.

## Administrative review — 18 December 2026

Owner authorized scheduling and GitHub publication, subject to consistency safeguards. **Scheduler activation BLOCKED; not registered; first scheduled execution NOT VERIFIED.** Review found that the timer called the shared capture routine without the manual CLI's quiet-window confirmation. InnoDB snapshots support concurrent transactional writes, but neither a timer nor before/after identity checks establish absence of concurrent DDL/deployments. No recurring quiet window or automatic coordination mechanism is established. The repository scheduler now fails closed for Railway before any remote call; no false confirmation was added. Scheduling requires a separately reviewed coordination mechanism before this guard can be removed. The previously prepared durable bundle is not approved for activation and must be rebuilt from the corrected, approved scheduler before use. The enable commands in this guide are reference only: **do not execute them while this blocker remains**. No immediate or scheduled backup was triggered in this review.

Existing safeguards pin staging project/environment/service and database UUID, require InnoDB and a stable MySQL instance, prevent overlapping captures with an exclusive lock, and prevent repeated scheduler attempts on a Lagos calendar day with an exclusive marker. The marker prevents scheduler duplicates, not separately approved manual captures. Failures produce sanitized generic codes; uncertain attempts require owner review, not retries. Missed 02:00–02:59 windows are not backfilled. Monitor capture freshness and investigate gaps before authorizing a replacement capture.

The owner reports Railway Hobby active, existing API/MySQL services online and persistent volume attached. The dashboard's native backup/scheduling/PITR Pro restriction is owner-reported; no subscription or infrastructure was changed. Spend limits, usage alerts, payment caps and current charges were not independently confirmed in this review. Hobby activation does not establish these billing controls. Confirm them separately before relying on cost limits. Independent encrypted offsite copies and separately recoverable backup/application keys remain outstanding production-readiness requirements. Retention stays seven daily/four weekly recovery points, review-only, with no deletion or uploads.

Completed capture/restoration evidence remains applicable; those tests were not repeated. Publication covers operations tooling and sanitized documentation only. Backup/local recovery scope passed; unattended scheduling scope remains blocked and must not be marked complete. PR merge remains subject to owner review.
