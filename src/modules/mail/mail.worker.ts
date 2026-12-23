import {
  reconcilePendingEvents,
  webhookHealth,
} from '@/modules/mail-webhooks/mail-webhooks.service.js';
import { z } from 'zod';
import type { MailJob } from '@prisma/client';
import { prisma } from '@/lib/prisma.js';
import { env } from '@/config/env.js';
import { logger } from '@/lib/logger.js';
import { seal, unseal } from '@/modules/auth/auth.crypto.js';
import { mailSchema, type Deliver } from '@/lib/mail/mail.schema.js';
import {
  deliverSnapshot,
  snapshotMail,
  snapshotSchema,
  transportIdentity,
} from '@/lib/mail/mail.delivery.js';
import { MailDeliveryError } from '@/lib/mail/resend.transport.js';
import * as repository from './mail.repository.js';
const knownCodes = new Set([
  'MAIL_TIMEOUT',
  'MAIL_RESPONSE_INVALID',
  'MAIL_CONFIGURATION_INVALID',
  'MAIL_PAYLOAD_INVALID',
  'MAIL_IDEMPOTENCY_CONFLICT',
  'MAIL_RATE_LIMITED',
  'MAIL_PROVIDER_UNAVAILABLE',
  'MAIL_PROVIDER_FORBIDDEN',
  'MAIL_PROVIDER_REJECTED',
  'MAIL_PROVIDER_QUOTA',
  'MAIL_SUBMISSION_UNCONFIRMED',
  'MAIL_PROVIDER_TEMPORARY',
]);
export type WorkerOptions = {
  clock?: () => Promise<Date>;
  random?: () => number;
  shouldStop?: () => boolean;
};
const terminal = (
  state: 'cancelled' | 'permanently_failed' | 'ambiguous',
  code: string,
  now: Date,
) => ({
  state,
  failureCode: code,
  terminalAt: now,
  claimId: null,
  leaseUntil: null,
});
export async function businessValid(job: MailJob, now: Date) {
  if (job.expiresAt <= now) return false;
  if (job.category === 'password-reset') {
    if (!job.validityHash) return false;
    const r = await prisma.passwordReset.findUnique({
      where: { tokenHash: job.validityHash },
      include: { user: true },
    });
    return (
      !!r &&
      r.expiresAt > now &&
      r.user.active &&
      r.authVersion === r.user.authVersion
    );
  }
  if (job.category === 'seller-invitation') {
    if (!job.validityHash) return false;
    const invitation = await prisma.sellerInvitation.findUnique({
      where: { tokenHash: job.validityHash },
      include: { seller: true },
    });
    return (
      !!invitation && invitation.expiresAt > now && invitation.seller.active
    );
  }
  return true;
}
export function retryDelay(
  attempt: number,
  random: number,
  retryAfterMs?: number,
) {
  const jitter = Math.max(0, Math.min(1, Number.isFinite(random) ? random : 0));
  const backoff = Math.min(
    1800000,
    30000 * 2 ** Math.max(0, attempt - 1) * (1 + jitter * 0.25),
  );
  return Math.max(
    Math.ceil(backoff),
    retryAfterMs !== undefined &&
      Number.isFinite(retryAfterMs) &&
      retryAfterMs >= 0
      ? retryAfterMs
      : 0,
  );
}
async function pauseProvider(provider: string, code: string) {
  await prisma.mailProviderControl.upsert({
    where: { provider },
    create: { provider, paused: true, failureCode: code },
    update: { paused: true, failureCode: code },
  });
}
export async function processClaim(
  job: MailJob,
  deliver: Deliver | undefined,
  options: WorkerOptions,
) {
  const clock = options.clock ?? repository.databaseNow;
  let now = await clock();
  const stop = async (
    code: string,
    state: 'cancelled' | 'permanently_failed' | 'ambiguous',
  ) =>
    repository.fencedUpdate(
      job,
      await clock(),
      terminal(state, code, await clock()),
    );
  if (!(await businessValid(job, now))) {
    await stop(
      'MAIL_BUSINESS_STALE',
      job.uncertain ? 'ambiguous' : 'cancelled',
    );
    return;
  }
  if (
    job.firstSubmittedAt &&
    now.getTime() >= job.firstSubmittedAt.getTime() + repository.IDEMPOTENCY_MS
  ) {
    await stop(
      'MAIL_IDEMPOTENCY_WINDOW_EXPIRED',
      job.uncertain ? 'ambiguous' : 'permanently_failed',
    );
    return;
  }
  let snapshot;
  try {
    snapshot = job.requestSnapshot
      ? snapshotSchema.parse(
          JSON.parse(unseal(job.requestSnapshot, `mail-request:${job.id}`)),
        )
      : snapshotMail(
          mailSchema.parse(JSON.parse(unseal(job.payload, `mail:${job.id}`))),
        );
  } catch {
    await stop(
      'MAIL_PAYLOAD_INVALID',
      job.uncertain ? 'ambiguous' : 'permanently_failed',
    );
    return;
  }
  const identity = transportIdentity(snapshot.provider);
  if (
    (job.provider && job.provider !== snapshot.provider) ||
    snapshot.provider !== env.MAIL_TRANSPORT ||
    (job.transportIdentity && job.transportIdentity !== identity)
  ) {
    await stop(
      'MAIL_TRANSPORT_CHANGED',
      job.uncertain ? 'ambiguous' : 'permanently_failed',
    );
    return;
  }
  // No automatic resubmission of an uncertain non-idempotent transport.
  if (job.uncertain && !repository.canRecover(job, now)) {
    await stop('MAIL_RECOVERY_UNSAFE', 'ambiguous');
    return;
  }
  const blocked = await prisma.mailProviderControl.findUnique({
    where: { provider: snapshot.provider },
  });
  if (blocked?.paused) {
    if (job.controlledReservedAt) {
      await stop('MAIL_PROVIDER_PAUSED', 'cancelled');
      return;
    }
    await repository.fencedUpdate(job, now, {
      state: 'retry_scheduled',
      availableAt: new Date(now.getTime() + 1800000),
      claimId: null,
      leaseUntil: null,
      failureCode: 'MAIL_PROVIDER_PAUSED',
    });
    return;
  }
  const requestSnapshot =
    job.requestSnapshot ??
    seal(JSON.stringify(snapshot), `mail-request:${job.id}`);
  // Preserve one encrypted copy; original content is transferred into the snapshot, not logged.
  const prepared = await repository.fencedUpdate(job, await clock(), {
    requestSnapshot,
    provider: snapshot.provider,
    transportIdentity: identity,
    payload: seal('{}', `mail:${job.id}`),
  });
  if (!prepared.count) return;
  if (options.shouldStop?.()) {
    if (job.controlledReservedAt) {
      await stop('MAIL_CONTROLLED_STOPPED', 'cancelled');
      return;
    }
    await repository.fencedUpdate(job, await clock(), {
      state: 'retry_scheduled',
      claimId: null,
      leaseUntil: null,
    });
    return;
  }
  now = await clock();
  if (!(await businessValid(job, now))) {
    await stop(
      'MAIL_BUSINESS_STALE',
      job.uncertain ? 'ambiguous' : 'cancelled',
    );
    return;
  }
  if (
    job.firstSubmittedAt &&
    now.getTime() + 30000 >=
      job.firstSubmittedAt.getTime() + repository.IDEMPOTENCY_MS
  ) {
    await stop(
      'MAIL_IDEMPOTENCY_WINDOW_EXPIRED',
      job.uncertain ? 'ambiguous' : 'permanently_failed',
    );
    return;
  }
  // Mark intent before I/O. A crash from here onward is conservatively uncertain.
  const submitted = await repository.fencedUpdate(job, now, {
    submissionStartedAt: now,
    firstSubmittedAt: job.firstSubmittedAt ?? now,
    attempts: { increment: 1 },
  });
  if (!submitted.count) return;
  if (options.shouldStop?.()) {
    if (job.controlledReservedAt) {
      await stop('MAIL_CONTROLLED_STOPPED', 'cancelled');
      return;
    }
    await repository.fencedUpdate(job, await clock(), {
      state: 'retry_scheduled',
      claimId: null,
      leaseUntil: null,
      submissionStartedAt: null,
      firstSubmittedAt: job.firstSubmittedAt,
      attempts: { decrement: 1 },
    });
    return;
  }

  const current = {
    ...job,
    provider: snapshot.provider,
    transportIdentity: identity,
    requestSnapshot,
    firstSubmittedAt: job.firstSubmittedAt ?? now,
    attempts: job.attempts + 1,
  };
  let receipt;
  try {
    receipt = deliver
      ? await deliver(snapshot.mail, job.id)
      : await deliverSnapshot(snapshot, job.id);
    // Injected legacy test transports may return void; real adapters always return a receipt.
    if (
      receipt &&
      (receipt.provider !== snapshot.provider ||
        (receipt.provider === 'resend' &&
          !z.string().uuid().safeParse(receipt.messageId).success))
    )
      throw new MailDeliveryError('ambiguous', 'MAIL_RESPONSE_INVALID');
  } catch (error) {
    now = await clock();
    const outcome =
      error instanceof MailDeliveryError ? error.outcome : 'ambiguous';
    const code =
      error instanceof MailDeliveryError && knownCodes.has(error.code)
        ? error.code
        : 'MAIL_SUBMISSION_UNCONFIRMED';
    const uncertain =
      job.uncertain ||
      outcome === 'ambiguous' ||
      code === 'MAIL_IDEMPOTENCY_CONFLICT';
    if (
      [
        'MAIL_PROVIDER_FORBIDDEN',
        'MAIL_PROVIDER_QUOTA',
        'MAIL_CONFIGURATION_INVALID',
      ].includes(code)
    )
      await pauseProvider(snapshot.provider, code);
    if (job.controlledReservedAt || outcome === 'permanent') {
      await repository.fencedUpdate(job, now, {
        ...terminal(uncertain ? 'ambiguous' : 'permanently_failed', code, now),
        uncertain,
      });
      return;
    }
    const safe = !uncertain || repository.canRecover(current, now);
    const delay = retryDelay(
      current.attempts,
      (options.random ?? Math.random)(),
      error instanceof MailDeliveryError ? error.retryAfterMs : undefined,
    );
    const next = new Date(now.getTime() + delay);
    const withinWindow =
      !!current.firstSubmittedAt &&
      next.getTime() + 30000 <
        current.firstSubmittedAt.getTime() + repository.IDEMPOTENCY_MS;
    if (
      safe &&
      current.attempts < repository.MAX_ATTEMPTS &&
      next < job.expiresAt &&
      withinWindow
    ) {
      await repository.fencedUpdate(job, now, {
        state: 'retry_scheduled',
        uncertain,
        failureCode: code,
        availableAt: next,
        claimId: null,
        leaseUntil: null,
      });
    } else
      await repository.fencedUpdate(job, now, {
        ...terminal(
          uncertain
            ? 'ambiguous'
            : next >= job.expiresAt
              ? 'cancelled'
              : 'permanently_failed',
          code,
          now,
        ),
        uncertain,
      });
    logger.warn(
      { jobId: job.id, code, outcome },
      'Email submission did not complete normally',
    );
    return;
  }
  // DB failure here must escape. Never reinterpret failed persistence as a provider rejection.
  now = await clock();
  await repository.fencedUpdate(job, now, {
    state: 'provider_accepted',
    providerMessageId: receipt?.messageId ?? null,
    acceptedAt: now,
    terminalAt: now,
    uncertain: false,
    claimId: null,
    leaseUntil: null,
    failureCode: null,
  });
}
export async function processMailBatch(
  deliver?: Deliver,
  options: WorkerOptions = {},
) {
  const clock = options.clock ?? repository.databaseNow;
  const recoveredLeases = await repository.recoverExpiredClaims(await clock());
  // Terminal evidence is preserved; this is a state transition, never a retention deletion.
  const now = await clock();
  await prisma.mailJob.updateMany({
    where: {
      controlledReservedAt: null,
      category: { not: 'legacy' },
      state: { in: ['pending', 'retry_scheduled'] },
      expiresAt: { lte: now },
      uncertain: false,
    },
    data: terminal('cancelled', 'MAIL_EXPIRED', now),
  });
  await prisma.mailJob.updateMany({
    where: {
      controlledReservedAt: null,
      category: { not: 'legacy' },
      state: { in: ['pending', 'retry_scheduled'] },
      expiresAt: { lte: now },
      uncertain: true,
    },
    data: terminal('ambiguous', 'MAIL_EXPIRED_UNCERTAIN', now),
  });
  const jobs = await prisma.mailJob.findMany({
    where: {
      state: { in: ['pending', 'retry_scheduled'] },
      controlledReservedAt: null,
      category: { not: 'legacy' },
      availableAt: { lte: now },
      attempts: { lt: repository.MAX_ATTEMPTS },
    },
    orderBy: [{ availableAt: 'asc' }, { createdAt: 'asc' }],
    take: 20,
    select: { id: true },
  });
  for (const { id } of jobs) {
    if (options.shouldStop?.()) break;
    const job = await repository.claimJob(id, await clock());
    if (job) await processClaim(job, deliver, options);
  }
  if (env.RESEND_WEBHOOK_ENABLED) {
    try {
      const reconciliation = await reconcilePendingEvents(
        undefined,
        options.shouldStop,
      );
      logger.info(
        { reconciliation, webhook: await webhookHealth() },
        'Email webhook reconciliation health',
      );
    } catch {
      logger.error(
        { code: 'WEBHOOK_RECONCILIATION_FAILED' },
        'Email webhook reconciliation failed',
      );
    }
  }
  return { ...(await repository.mailHealth(await clock())), recoveredLeases };
}
