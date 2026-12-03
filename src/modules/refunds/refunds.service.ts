import { present as presentOrder } from '@/modules/orders/orders.service.js';
import { randomUUID } from 'node:crypto';
import type { Refund, Prisma } from '@prisma/client';
import { AppError } from '@/lib/errors.js';
import { present as presentPayment } from '@/modules/payments/payments.service.js';
import { config } from '@/modules/payments/paystack.js';
import * as repo from './refunds.repository.js';
import * as provider from './refunds.provider.js';
import type { ProviderRefund } from './refunds.schema.js';

type Stored = Prisma.PaymentGetPayload<{ include: typeof repo.include }>;
export function presentRefund(refund: Refund) {
  return {
    id: refund.id,
    reference: refund.reference,
    amount: Number(refund.amount),
    reason: refund.reason,
    status: refund.status,
    providerId: refund.providerId,
    createdAt: refund.createdAt.toISOString(),
    updatedAt: refund.updatedAt.toISOString(),
    checkedAt: refund.checkedAt?.toISOString() ?? null,
  };
}
function summary(payment: Stored) {
  return {
    ...presentPayment(payment),
    id: payment.id,
    orderStatus: payment.order.status,
    stockReleasedAt: payment.order.stockReleasedAt?.toISOString() ?? null,
    refund: payment.refund ? presentRefund(payment.refund) : null,
  };
}
async function find(id: string) {
  const payment = await repo.find(id);
  if (!payment)
    throw new AppError(404, 'Payment not found', 'PAYMENT_NOT_FOUND');
  return payment;
}
export async function detail(id: string) {
  const payment = await find(id);
  return {
    ...summary(payment),
    order: presentOrder(payment.order),
    audit: (await repo.audits(id)).map((a) => ({
      id: a.id,
      actorId: a.actorId,
      action: a.action,
      note: a.note,
      createdAt: a.createdAt.toISOString(),
    })),
  };
}
export async function list(query: { status: Stored['status']; page: number }) {
  return repo.prisma.$transaction(
    async (tx) => {
      const where = { status: query.status };
      const total = await tx.payment.count({ where });
      const pages = Math.max(1, Math.ceil(total / 20));
      const page = Math.min(query.page, pages);
      const payments = await tx.payment.findMany({
        where,
        include: repo.include,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 20,
        skip: (page - 1) * 20,
      });
      return { payments: payments.map(summary), total, pages, page };
    },
    { isolationLevel: 'RepeatableRead' },
  );
}
function checkMode(payment: Stored) {
  if (payment.mode !== config().mode)
    throw new AppError(409, 'Payment mode mismatch', 'PAYMENT_MODE_MISMATCH');
}
async function record(
  id: string,
  data: ProviderRefund,
  actorId: string | null,
) {
  const payment = await find(id);
  return repo.transaction(async (tx) => {
    await repo.lockOrder(tx, payment.orderId);
    const current = await tx.payment.findUniqueOrThrow({
      where: { id },
      include: repo.include,
    });
    const refund = current.refund!;
    if (
      data.reference !== refund.reference ||
      data.transaction !== current.transactionId ||
      BigInt(data.amount) !== refund.amount ||
      data.domain !== current.mode ||
      (refund.providerId && data.id !== refund.providerId)
    )
      throw new AppError(
        409,
        'Refund details do not match payment',
        'REFUND_MISMATCH',
      );
    // A stale provider read must never undo a confirmed processed refund.
    if (refund.status === 'processed') return;
    await tx.refund.update({
      where: { id: refund.id },
      data: {
        status: data.status,
        providerId: data.id,
        leaseUntil: null,
        checkedAt: new Date(),
      },
    });
    if (refund.status !== data.status || refund.providerId !== data.id)
      await tx.paymentAudit.create({
        data: {
          paymentId: id,
          actorId,
          action: 'refund_status',
          note: data.status,
        },
      });
    if (data.status === 'processed') {
      await tx.payment.update({
        where: { id },
        data: { status: 'refunded', authorizationUrl: null },
      });
    }
  });
}
export async function initiate(
  id: string,
  actorId: string,
  key: string,
  reason: string,
) {
  const payment = await find(id);
  checkMode(payment);
  const claim = await repo.transaction(async (tx) => {
    await repo.lockOrder(tx, payment.orderId);
    const current = await tx.payment.findUniqueOrThrow({
      where: { id },
      include: repo.include,
    });
    let refund = current.refund;
    if (refund) {
      if (refund.idempotencyKey !== key || refund.reason !== reason)
        throw new AppError(
          409,
          'A refund already exists; reuse its original request or verify it',
          'REFUND_CONFLICT',
        );
      if (
        !['submitting', 'unknown'].includes(refund.status) ||
        (refund.leaseUntil && refund.leaseUntil > new Date())
      )
        return { refund, claimed: false, retry: false };
    } else {
      if (
        current.status !== 'review_required' ||
        !current.paidAt ||
        !current.transactionId ||
        current.order.status !== 'cancelled' ||
        !current.order.stockReleasedAt ||
        current.amount !== current.order.total
      )
        throw new AppError(
          409,
          'Only verified late payments on expired orders can be refunded here',
          'REFUND_NOT_ELIGIBLE',
        );
      refund = await tx.refund.create({
        data: {
          paymentId: id,
          reference: `CADNAREF-${randomUUID()}`,
          amount: current.amount,
          idempotencyKey: key,
          reason,
        },
      });
      await tx.paymentAudit.create({
        data: {
          paymentId: id,
          actorId,
          action: 'refund_requested',
          note: reason,
        },
      });
    }
    const retry = current.refund !== null;
    refund = await tx.refund.update({
      where: { id: refund.id },
      data: { leaseUntil: new Date(Date.now() + 60000) },
    });
    return { refund, claimed: true, retry };
  });
  if (claim.claimed) {
    try {
      let result = claim.retry
        ? await provider.lookup(claim.refund.reference)
        : null;
      if (!result) {
        try {
          result = await provider.create(
            claim.refund.reference,
            payment.reference,
            claim.refund.amount,
          );
        } catch (error) {
          // Includes duplicate-reference 409 and responses lost after provider acceptance.
          result = await provider.lookup(claim.refund.reference);
          if (!result) throw error;
        }
      }
      await record(id, result, actorId);
    } catch {
      await repo.transaction(async (tx) => {
        await repo.lockOrder(tx, payment.orderId);
        const changed = await tx.refund.updateMany({
          where: {
            id: claim.refund.id,
            status: { in: ['submitting', 'unknown'] },
          },
          data: { status: 'unknown', leaseUntil: null, checkedAt: new Date() },
        });
        if (changed.count)
          await tx.paymentAudit.create({
            data: {
              paymentId: id,
              actorId,
              action: 'refund_uncertain',
              note: 'Provider outcome not confirmed; verify or retry the original request',
            },
          });
      });
      throw new AppError(
        502,
        'Refund outcome is uncertain; verify or retry the original request',
        'REFUND_UNCERTAIN',
      );
    }
  }
  return detail(id);
}
export async function verify(id: string, actorId: string | null) {
  const payment = await find(id);
  if (!payment.refund)
    throw new AppError(404, 'Refund not found', 'REFUND_NOT_FOUND');
  if (payment.refund.status === 'processed') return detail(id);
  checkMode(payment);
  const result = await provider.lookup(payment.refund.reference);
  if (!result)
    throw new AppError(
      409,
      'Refund is not yet visible at provider; retry the original request',
      'REFUND_NOT_CONFIRMED',
    );
  await record(id, result, actorId);
  return detail(id);
}
export async function processRefundBatch() {
  const now = new Date();
  const refunds = await repo.prisma.refund.findMany({
    where: {
      status: { not: 'processed' },
      AND: [
        { OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
        {
          OR: [
            { checkedAt: null },
            { checkedAt: { lte: new Date(Date.now() - 60000) } },
          ],
        },
      ],
    },
    orderBy: [{ checkedAt: 'asc' }, { id: 'asc' }],
    take: 50,
  });
  let failed = 0;
  for (const refund of refunds) {
    try {
      await verify(refund.paymentId, null);
    } catch {
      failed++;
    } finally {
      await repo.prisma.refund.update({
        where: { id: refund.id },
        data: { checkedAt: new Date() },
      });
    }
  }
  return { processed: refunds.length, failed };
}
