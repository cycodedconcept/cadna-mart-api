import {
  Prisma,
  type MailDeliveryEvidence,
  type MailWebhookEvent,
} from '@prisma/client';
import { prisma } from '@/lib/prisma.js';
import { AppError } from '@/lib/errors.js';
import { failureCode, type WebhookEvent } from './mail-webhooks.schema.js';

const fields = {
  'email.sent': 'sentAt',
  'email.delivered': 'deliveredAt',
  'email.delivery_delayed': 'delayedAt',
  'email.bounced': 'bouncedAt',
  'email.complained': 'complainedAt',
  'email.failed': 'failedAt',
} as const;
const latest = (a: Date | null, b: Date) => (a && a > b ? a : b);

// Independent evidence avoids a lossy status ranking. Adverse facts remain visible forever
// until an explicitly approved retention policy applies; no send state is changed here.
export function deliveryDisposition(e: MailDeliveryEvidence) {
  if (e.complainedAt) return 'complained';
  if ((e.bouncedAt || e.failedAt) && e.deliveredAt)
    return 'conflicting_terminal_evidence';
  if (e.bouncedAt) return 'bounced';
  if (e.failedAt) return 'failed';
  if (e.deliveredAt) return 'delivered';
  if (e.delayedAt) return 'delayed';
  return 'sent';
}

async function transaction<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 2000,
        timeout: 5000,
      });
    } catch (error) {
      // Bounded local transaction retry; never a provider submission.
      if (
        attempt < 2 &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2034', 'P2002'].includes(error.code)
      )
        continue;
      throw error;
    }
  }
}
async function reconcile(
  tx: Prisma.TransactionClient,
  event: MailWebhookEvent,
  now: Date,
) {
  if (event.reconciledAt) return true;
  const jobs = await tx.mailJob.findMany({
    where: {
      provider: 'resend',
      providerMessageId: event.providerMessageId,
    },
    select: { id: true, category: true },
    take: 2,
  });
  if (jobs.length !== 1 || jobs[0]!.category === 'legacy') {
    await tx.mailWebhookEvent.update({
      where: { eventId: event.eventId },
      data: { nextCheckAt: new Date(now.getTime() + 900000) },
    });
    return false;
  }
  const jobId = jobs[0]!.id;
  // Serialize different events for one job, independently of worker claim fencing.
  await tx.$queryRaw`SELECT id FROM mail_jobs WHERE id = ${jobId} FOR UPDATE`;
  const job = await tx.mailJob.findUnique({ where: { id: jobId } });
  if (
    !job ||
    job.provider !== 'resend' ||
    job.providerMessageId?.toLowerCase() !== event.providerMessageId ||
    job.category === 'legacy'
  )
    return false;
  const existing = await tx.mailDeliveryEvidence.findUnique({
    where: { jobId },
  });
  const field = fields[event.eventType as keyof typeof fields];
  const data = {
    [field]: latest(existing?.[field] ?? null, event.eventAt),
    lastEventAt: latest(existing?.lastEventAt ?? null, event.eventAt),
  };
  await tx.mailDeliveryEvidence.upsert({
    where: { jobId },
    create: { jobId, ...data },
    update: data,
  });
  await tx.mailWebhookEvent.update({
    where: { eventId: event.eventId },
    data: { jobId, reconciledAt: now },
  });
  return true;
}

export async function persistEvent(
  eventId: string,
  payloadHash: string,
  event: WebhookEvent,
) {
  return transaction(async (tx) => {
    const previous = await tx.mailWebhookEvent.findUnique({
      where: { eventId },
    });
    if (!previous)
      await tx.mailWebhookEvent.create({
        data: {
          eventId,
          payloadHash,
          eventType: event.type,
          providerMessageId: event.data.email_id.toLowerCase(),
          eventAt: new Date(event.created_at),
          failureCode: failureCode(event),
        },
      });
    await tx.$queryRaw`SELECT eventId FROM mail_webhook_events WHERE eventId = ${eventId} FOR UPDATE`;
    const stored = await tx.mailWebhookEvent.findUniqueOrThrow({
      where: { eventId },
    });
    if (stored.payloadHash !== payloadHash)
      throw new AppError(
        409,
        'Webhook event conflict',
        'WEBHOOK_EVENT_CONFLICT',
      );
    const matched = await reconcile(tx, stored, new Date());
    return { duplicate: !!previous, matched };
  });
}

export async function reconcilePendingEvents(
  now = new Date(),
  shouldStop: () => boolean = () => false,
) {
  const events = await prisma.mailWebhookEvent.findMany({
    where: { reconciledAt: null, nextCheckAt: { lte: now } },
    orderBy: [{ nextCheckAt: 'asc' }, { eventId: 'asc' }],
    take: 50,
    select: { eventId: true },
  });
  let reconciled = 0;
  let inspected = 0;
  const started = Date.now();
  for (const { eventId } of events) {
    if (shouldStop() || Date.now() - started >= 5000) break;
    inspected++;
    const matched = await transaction(async (tx) => {
      await tx.$queryRaw`SELECT eventId FROM mail_webhook_events WHERE eventId = ${eventId} FOR UPDATE`;
      const event = await tx.mailWebhookEvent.findUnique({
        where: { eventId },
      });
      return event && !event.reconciledAt ? reconcile(tx, event, now) : false;
    });
    if (matched) reconciled++;
  }
  return { inspected, reconciled };
}

export async function webhookHealth() {
  const [counts, unmatched] = await Promise.all([
    prisma.mailWebhookEvent.groupBy({
      by: ['eventType'],
      _count: { _all: true },
    }),
    prisma.mailWebhookEvent.count({ where: { reconciledAt: null } }),
  ]);
  return {
    events: Object.fromEntries(counts.map((e) => [e.eventType, e._count._all])),
    unmatched,
  };
}
