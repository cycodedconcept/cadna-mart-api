import { randomUUID } from 'node:crypto';
import type { MailJob, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma.js';
export const LEASE_MS = 90000;
export const MAX_ATTEMPTS = 5;
// One hour safety margin inside Resend's documented 24-hour retention.
export const IDEMPOTENCY_MS = 23 * 60 * 60 * 1000;
export async function databaseNow(): Promise<Date> {
  const rows = await prisma.$queryRaw<
    { now: Date }[]
  >`SELECT UTC_TIMESTAMP(3) AS now`;
  return rows[0]!.now;
}
export async function fencedUpdate(
  job: Pick<MailJob, 'id' | 'claimId'>,
  now: Date,
  data: Prisma.MailJobUpdateManyMutationInput,
) {
  return prisma.mailJob.updateMany({
    where: {
      id: job.id,
      state: 'processing',
      claimId: job.claimId,
      leaseUntil: { gt: now },
    },
    data,
  });
}
export function canRecover(job: MailJob, now: Date) {
  return (
    job.provider === 'resend' &&
    !!job.requestSnapshot &&
    !!job.transportIdentity &&
    !!job.firstSubmittedAt &&
    now.getTime() < job.firstSubmittedAt.getTime() + IDEMPOTENCY_MS &&
    job.attempts < MAX_ATTEMPTS
  );
}
export async function claimJob(id: string, now: Date) {
  const claimId = randomUUID();
  const changed = await prisma.mailJob.updateMany({
    where: {
      id,
      controlledReservedAt: null,
      state: { in: ['pending', 'retry_scheduled'] },
      category: { not: 'legacy' },
      availableAt: { lte: now },
      attempts: { lt: MAX_ATTEMPTS },
    },
    data: {
      state: 'processing',
      claimId,
      leaseUntil: new Date(now.getTime() + LEASE_MS),
      submissionStartedAt: null,
    },
  });
  if (!changed.count) return null;
  return prisma.mailJob.findFirst({
    where: { id, claimId, state: 'processing' },
  });
}
export async function recoverExpiredClaims(now: Date) {
  const expired = await prisma.mailJob.findMany({
    where: {
      state: 'processing',
      controlledReservedAt: null,
      leaseUntil: { lte: now },
    },
    orderBy: { leaseUntil: 'asc' },
    take: 100,
  });
  for (const job of expired) {
    const submitted = !!job.submissionStartedAt;
    const uncertain = submitted || job.uncertain;
    const retry = (!submitted && !uncertain) || canRecover(job, now);
    await prisma.mailJob.updateMany({
      where: {
        id: job.id,
        state: 'processing',
        claimId: job.claimId,
        leaseUntil: { lte: now },
      },
      data: {
        state: retry ? 'retry_scheduled' : 'ambiguous',
        uncertain,
        claimId: null,
        leaseUntil: null,
        failureCode: submitted
          ? 'MAIL_LEASE_SUBMISSION_UNCERTAIN'
          : 'MAIL_LEASE_EXPIRED',
        availableAt: new Date(now.getTime() + 30000),
        terminalAt: retry ? null : now,
      },
    });
  }
  return expired.length;
}
export async function mailHealth(now: Date) {
  const [
    groups,
    oldest,
    expiredLeases,
    retries,
    configFailures,
    uncertainSubmissions,
  ] = await Promise.all([
    prisma.mailJob.groupBy({ by: ['state'], _count: { _all: true } }),
    prisma.mailJob.findFirst({
      where: { state: { in: ['pending', 'retry_scheduled'] } },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    }),
    prisma.mailJob.count({
      where: {
        state: 'processing',
        leaseUntil: { lte: now },
      },
    }),
    prisma.mailJob.aggregate({
      where: { category: { not: 'legacy' } },
      _sum: { attempts: true },
      _count: { firstSubmittedAt: true },
    }),
    prisma.mailProviderControl.count({ where: { paused: true } }),
    prisma.mailJob.count({ where: { uncertain: true } }),
  ]);
  return {
    states: Object.fromEntries(groups.map((g) => [g.state, g._count._all])),
    oldestPendingSeconds: oldest
      ? Math.max(
          0,
          Math.floor((now.getTime() - oldest.createdAt.getTime()) / 1000),
        )
      : 0,
    expiredLeases,
    uncertainSubmissions,
    submissionAttempts: retries._sum.attempts ?? 0,
    retryAttempts: Math.max(
      0,
      (retries._sum.attempts ?? 0) - retries._count.firstSubmittedAt,
    ),
    pausedProviders: configFailures,
  };
}
