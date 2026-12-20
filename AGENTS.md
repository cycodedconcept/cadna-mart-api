# CADNA Mart API engineering rules

- Use Node.js 22+, Express 5, strict TypeScript and Prisma with MariaDB.
- Keep features under `src/modules/<feature>/` with routes, schemas, services and repositories as complexity requires. Shared infrastructure belongs in config, lib or middleware. Keep app creation separate from process startup.
- Represent all money as non-negative safe integer kobo. Never use floating point naira for accounting. Recalculate prices and totals on the server.
- Validate every input (body, query, route params, relevant headers and external callbacks) with zod. Use parsed values from `res.locals.input`.
- Enforce authentication and explicit role checks on every admin route; enforce ownership on customer resources.
- Add tests for every endpoint, including invalid input, failures, authentication and authorization where applicable. Use only DATABASE_URL_TEST with a database name ending in `_test`; never reset development or production databases.
- Return consistent AppError envelopes; never expose internal errors or credentials. Log no request bodies, tokens or secrets.
- Never commit secrets. Keep `.env` ignored and `.env.example` documented.
- Generate OpenAPI from zod schemas and update docs/api-contract.md as contracts become real.
- Write `docs/milestones/M<n>.md` at the end of each milestone with scope, validation results and limitations.
- Run `npm run validate` before completing work. Keep migrations and package-lock.json committed.
- Use conventional commits. After completing and validating each milestone, commit and push its branch to GitHub (user preference updated 2026-11-29).

## M10C dependency security requirements

- M10C overrides the automatic publication preference above: stop after local implementation, validation and documentation. Commit, push, PR creation, merge and deployment require explicit owner authorization after review.
- Keep remediation limited to compatible dependency resolutions. Keep Prisma CLI and Client aligned; do not automatically downgrade Prisma, upgrade to Prisma 7, or use `npm audit fix --force`.
- Assess both full and omit-dev audits because the documented deployment retains development tooling. Verify advisory ranges, installed paths and scoped overrides; a clean audit alone is not proof of application security.
- Validate the scoped Effect override with Prisma configuration loading, generation, schema validation, unchanged migration checksums and local MySQL regression checks. Reassess and remove the override when a compatible parent release supplies the fix.
- Use disposable local MySQL 8.4.13 and synthetic data for M10C. Preserve all eleven migrations and existing API contracts. No Railway/Truehost access, deployment/configuration changes, staging requests or reuse of prior acceptance authorization.
- Preserve uncommitted operational evidence in the primary worktree. Include only reviewed dependency changes and sanitized M10C documentation in the candidate.

## Email reliability rollout safeguards

- Preserve immutable encrypted mail snapshots and job-derived provider idempotency keys. Never blindly resend ambiguous or legacy jobs. Provider acceptance is not confirmed delivery.
- Stop old mail workers before the M12D additive migration; old workers ignore durable states. Legacy jobs require explicit review and remain quarantined. Remote migration/deployment requires separate owner approval.
- Do not enable destructive mail retention cleanup or unattended backups without approval. Preserve the M11 operational backlog and quiet-window safeguard.

- Resend webhooks must remain disabled until separately authorized activation. Verify original raw bytes with the official verifier before parsing; preserve durable event-ID deduplication and keep delivery evidence separate from submission state. Never correlate unknown events by recipient or automatically resend after a webhook.

## M12 release safeguards

- M12F authorizes only validated feature-branch publication and PR review. Do not merge, deploy, migrate a remote database, activate a worker/webhook or send real email without separate owner authorization.
- Verify the remote integration SHA and disabled Railway automatic deployment before pushing. Do not bypass hooks or required checks; report the blocker if normal publication cannot complete.
- Preserve all thirteen reviewed migrations, legacy-job quarantine and application encryption-key continuity. Use only disposable local synthetic databases for release validation. M11 backup scheduling remains disabled and retention remains review-only.
