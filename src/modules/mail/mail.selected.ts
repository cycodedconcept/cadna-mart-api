import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma.js';
import { env } from '@/config/env.js';
import { unseal } from '@/modules/auth/auth.crypto.js';
import { mailSchema, type Deliver } from '@/lib/mail/mail.schema.js';
import {
  selectedApproval,
  type SelectedApproval,
} from './mail.selected-policy.js';
import { databaseNow, LEASE_MS } from './mail.repository.js';
import { processClaim, type WorkerOptions } from './mail.worker.js';

export function approvalMatchesRuntime(
  approval: SelectedApproval,
  release: string | undefined,
) {
  const url = new URL(env.DATABASE_URL);
  return (
    approval.releaseSha === release &&
    approval.databaseHost === url.hostname &&
    approval.databasePort === (url.port || '3306') &&
    approval.databaseName === decodeURIComponent(url.pathname.slice(1))
  );
}
export async function executeSelectedJob(
  jobId: string,
  input: SelectedApproval,
  release: string | undefined,
  deliver?: Deliver,
  options: WorkerOptions = {},
) {
  const approval = selectedApproval.parse(input);
  if (
    jobId !== approval.jobId ||
    !approvalMatchesRuntime(approval, release) ||
    env.MAIL_TRANSPORT !== 'resend'
  )
    throw new Error('CONTROLLED_APPROVAL_MISMATCH');
  const clock = options.clock ?? databaseNow;
  // No automatic transaction retry: an uncertain commit must never lead to dispatch.
  const job = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM mail_jobs WHERE id = ${jobId} FOR UPDATE`;
    const now = await clock();
    const expiry = new Date(approval.expiresAt).getTime();
    if (expiry <= now.getTime() || expiry > now.getTime() + 15 * 60 * 1000)
      throw new Error('CONTROLLED_APPROVAL_EXPIRED');
    const row = await tx.mailJob.findUnique({ where: { id: jobId } });
    if (
      !row ||
      row.category !== 'welcome' ||
      row.state !== 'pending' ||
      row.attempts !== 0 ||
      row.controlledReservedAt ||
      row.claimId ||
      row.leaseUntil ||
      row.firstSubmittedAt ||
      row.submissionStartedAt ||
      row.requestSnapshot ||
      row.uncertain ||
      row.providerMessageId ||
      row.expiresAt <= now ||
      row.availableAt > now
    )
      throw new Error('CONTROLLED_JOB_INELIGIBLE');
    const hash = createHash('sha256').update(row.payload).digest('hex');
    const mail = mailSchema.parse(
      JSON.parse(unseal(row.payload, `mail:${row.id}`)),
    );
    if (hash !== approval.payloadSha256 || mail.to !== approval.recipient)
      throw new Error('CONTROLLED_JOB_MISMATCH');
    return tx.mailJob.update({
      where: { id: row.id },
      data: {
        controlledReservedAt: now,
        state: 'processing',
        claimId: randomUUID(),
        leaseUntil: new Date(now.getTime() + LEASE_MS),
        failureCode: 'MAIL_CONTROLLED_RESERVED',
      },
    });
  });
  // Reservation is committed BEFORE any provider call. Every exit/crash consumes it.
  await processClaim(job, deliver, options);
  const result = await prisma.mailJob.findUniqueOrThrow({
    where: { id: jobId },
  });
  return {
    jobId,
    state: result.state,
    reserved: true,
    attempts: result.attempts,
    reconciliationRequired:
      result.state === 'processing' || result.state === 'ambiguous',
    accepted: result.state === 'provider_accepted',
  };
}
