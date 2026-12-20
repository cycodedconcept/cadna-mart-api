# M12B — Resend HTTPS provider implementation

18 December 2026 (Africa/Lagos). Local implementation only; live activation and publication are not authorized.

## Architecture and scope

Base: `176380169ffc5a6896fc718c6b66d65973d1e0e8`; isolated branch `feature/m12-email-integration`, worktree `/private/tmp/cadna-m12-email`. The original working tree and unrelated evidence remain untouched. M12A documents were copied into this branch, then appended rather than erasing historical findings. AGENTS.md is unchanged; no new operational policy is necessary.

Native Node 22 fetch was chosen over the official SDK: the required surface is one POST, existing HTTP injection patterns are sufficient, and explicit timeout/retry behavior is easier to review without SDK defaults or a new dependency. Existing Zod validates contracts; package.json and package-lock.json are unchanged.

Files: `src/lib/mail/mail.schema.ts` (shared existing Mail/Deliver seam with optional HTML); `src/lib/mail/resend.transport.ts` (provider adapter and sanitized error class); `src/modules/auth/auth.mail.ts` (selection/re-exports); `src/config/env.ts`; `.env.example`; `tests/setup.ts`; new unit `mail-transport.test.ts` and integration `mail-resend.test.ts`; README and the three M12 documents. No business producer or authentication route/template was changed.

## Provider contract and settings

Checked official documentation before implementation: [send endpoint](https://resend.com/docs/api-reference/emails/send-email), [error types](https://resend.com/docs/api-reference/errors), [idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys).

POST is fixed to `https://api.resend.com/emails`, with Bearer authorization, JSON content type, server-configured from address, validated recipient/subject/text and optional HTML. No client-configurable provider URL, redirects, attachments or arbitrary headers. Text remains required for compatibility and accessible fallback. Subject CR/LF, malformed recipient, oversized content and invalid UUID are rejected before HTTP. Success requires a bounded JSON response with UUID ID. The existing Promise<void> interface means the validated ID is not persisted or exposed; resolution means provider acceptance only.

Configuration: `MAIL_TRANSPORT=resend`, `RESEND_API_KEY` matching a nonempty `re_` token shape, existing `MAIL_FROM`, optional `RESEND_TIMEOUT_MS` default 10000 (integer 1000–30000). Syntax checking cannot prove a key is active or authorized. SMTP/file do not require a Resend key; existing conditional SMTP checks remain. Production still requires HTTPS frontend URLs and forbids file transport. No actual secret is added to documentation or examples; no Railway setting was touched.

A full operation deadline covers both fetch and body reads. Abort is signaled at timeout and completion, and a Promise race bounds completion even with an unresponsive injected client. Response data is capped at 16 KiB. Every invocation makes at most one provider call, with no automatic retry/fallback. All unknown errors are replaced, never chained with raw causes.

## Outcome classification

| Condition                                                  | Classification / behavior                                                                        |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Valid success envelope                                     | Accepted only; returns void, not a delivery receipt                                              |
| Invalid local config/payload/job ID                        | Permanent; no HTTP                                                                               |
| 401/403 authentication, sender/domain or permission denial | Permanent; generic forbidden code, no provider body exposed                                      |
| Other 4xx rejection (except 409/429)                       | Permanent; generic rejection code                                                                |
| 429 rate limit                                             | Retryable category; no internal retry; quota-specific scheduling and Retry-After policy deferred |
| 409 concurrent_idempotent_requests                         | Retryable same logical job; no internal retry                                                    |
| Other 409 / payload-key conflict                           | Permanent investigation; never invent a new key                                                  |
| 5xx                                                        | Ambiguous conservatively: may have accepted before error; requires safe same-key handling        |
| Network failure, timeout, malformed/oversized acceptance   | Ambiguous; no internal retry, no raw response/cause                                              |

MailDeliveryError extends the existing AppError envelope with static safe codes/message and `outcome`. No key, recipient, reset link, message body, provider error message or Authorization header is logged. The existing worker catches errors and logs only job ID and its existing warning. **It does not yet consume these classifications**: all failures retain the existing up-to-five retry behavior. This limitation blocks any claim of complete reliable live delivery and is deferred to M12D rather than silently redesigning the worker in M12B.

## Idempotency and security limits

The key is `cadna-mail/<immutable-job-uuid>` and remains stable across retries. Resend documents a 24-hour retention window and matching-request requirement. No exactly-once guarantee is made. Sender configuration or template/payload changes between retries can conflict; immutable full-request snapshots, first-attempt tracking, horizon enforcement and durable provider IDs require M12D. Do not change provider or sender mid-flight to bypass a conflict.

Encrypted queue AAD/key handling and single-use hashed reset-token checks remain unchanged. No auth enumeration response, MFA behavior, seller invitation behavior or endpoint contract changed. Optional HTML is trusted server-produced content, not a new untrusted HTML endpoint; future templates must escape content in M12C. File delivery still writes sensitive links locally using existing private modes and is not a production fallback.

## Validation

Focused test results and static checks are recorded below after execution. Provider requests use injected fake fetch or the existing global denied-by-default fetch mock. SMTP and filesystem transport compatibility tests use mocks; no SMTP connection or real file containing a reset link is made. Test setup pins synthetic Resend values so dotenv cannot restore live email credentials. Integration tests use only a newly created disposable loopback MySQL 8.4.13 `_test` database and synthetic accounts. Existing migrations may be applied to that disposable database; no new migration or active database change is introduced.

## Deferred work and future activation

M12C owner-approved templates/workflows; M12D durable outcomes, quota/Retry-After scheduling, lease fencing, expired/superseded-job cancellation and immutable request tracking; M12E authenticated webhook/replay reconciliation. Worker runtime/supervision stays coordinated with M14. Separate approval is required for any earlier isolated worker invocation, which also performs expired authentication-record cleanup.

Future Railway activation requires explicit release approval, verified sender domain/DNS, scoped private API key, owner acceptance of pricing/quotas/privacy, approved sender and frontend origins, controlled recipient/send budget and monitoring. None was configured or tested live. Keep AUTH_ENCRYPTION_KEY unchanged. Rollback is to pause sending and preserve queued evidence; SMTP is not a workable automatic Hobby fallback.

M11 remains PASS for manual backup/local recovery only. Unattended backup scheduling remains disabled/fail closed; first scheduled verification, independent encrypted offsite storage, backup/application-key escrow, failure monitoring, billing controls/current charges and PITR assessment stay open. No provider activation, real email, remote database access, webhook, deployment, backup activation or GitHub publication occurred.

### Final local validation — PASS

96 distinct focused tests passed: 95 across the email adapter, mocked Resend recovery integration, existing authentication and foundation suites, plus the targeted existing seller single-use recovery/session-revocation test (70 unrelated seller tests skipped). After improving the stable-key assertion to retry an identical payload, all 36 adapter tests passed again. No external provider requests or real emails occurred; all provider calls were mocked. Disposable MySQL 8.4.13 used synthetic accounts only.

Full repository ESLint, TypeScript `tsc --noEmit`, production build, formatting and `git diff --check` passed. The existing Prisma package.json configuration deprecation warning remains. No full regression suite was repeated. Schema, package manifest/lockfile and all eleven migration SQL files are byte-identical to the approved integration. No migration was created; existing migrations were applied only to the disposable test database. Local implementation is PASS, not live delivery acceptance. Changes remain uncommitted and unpublished.
