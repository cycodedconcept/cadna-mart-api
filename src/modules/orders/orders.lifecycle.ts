import { enqueueTemplate as enqueueMail } from '@/modules/mail/mail.outbox.js';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma.js';
import { AppError } from '@/lib/errors.js';
import {
  lockOrder,
  transaction,
} from '@/modules/payments/payments.repository.js';
import { apply } from '@/modules/payments/payments.service.js';
import * as paystack from '@/modules/payments/paystack.js';

// All stock release and payment settlement serialize on the same order row.
export async function expireOrder(id: string) {
  return transaction(async (tx) => {
    await lockOrder(tx, id);
    const order = await tx.order.findUniqueOrThrow({
      where: { id },
      include: { payment: true, items: { orderBy: { productId: 'asc' } } },
    });
    const now = new Date();
    if (
      order.status !== 'pending' ||
      order.paymentStatus !== 'unpaid' ||
      order.stockReleasedAt ||
      !order.paymentExpiresAt ||
      order.paymentExpiresAt > now
    )
      return false;
    const payment = order.payment;
    // Only a fresh provider verification in this pass can authorize release of a payment-backed order.
    if (payment) return false;
    await release(tx, order, now);
    return true;
  });
}

type Tx = Prisma.TransactionClient;
async function release(
  tx: Tx,
  order: {
    id: string;
    items: { productId: string; quantity: number; sellerId: string | null }[];
  },
  now: Date,
) {
  for (const item of order.items) {
    const changed = await tx.product.updateMany({
      where: {
        id: item.productId,
        sellerId: item.sellerId,
        stock: { lte: 4294967295 - item.quantity },
      },
      data: { stock: { increment: item.quantity }, version: { increment: 1 } },
    });
    if (changed.count !== 1)
      throw new AppError(
        409,
        'Inventory needs manual review',
        'INVENTORY_REVIEW_REQUIRED',
      );
  }
  await tx.order.update({
    where: { id: order.id },
    data: { status: 'cancelled', stockReleasedAt: now },
  });
  const cancelled = await tx.order.findUniqueOrThrow({
    where: { id: order.id },
    select: {
      reference: true,
      customer: { select: { email: true, active: true } },
    },
  });
  if (cancelled.customer.active)
    await enqueueMail(tx, {
      kind: 'order-cancelled',
      to: cancelled.customer.email,
      audience: 'customer',
      reference: cancelled.reference,
    });
  await tx.payment.updateMany({
    where: { orderId: order.id },
    data: { authorizationUrl: null, initToken: null, initLeaseUntil: null },
  });
}

export async function reconcileOrder(id: string) {
  const order = await prisma.order.findUniqueOrThrow({
    where: { id },
    include: { payment: true },
  });
  if (order.paymentStatus === 'paid') return;
  const payment = order.payment;
  if (!payment) {
    await expireOrder(id);
    return;
  }
  if (
    payment.status === 'review_required' ||
    payment.status === 'succeeded' ||
    (payment.initLeaseUntil && payment.initLeaseUntil > new Date())
  )
    return;
  if (payment.mode !== paystack.config().mode)
    throw new AppError(409, 'Payment mode mismatch', 'PAYMENT_MODE_MISMATCH');
  const verified = await paystack.verify(payment.reference);
  await apply(payment, verified);
  if (verified.status !== 'failed' && verified.status !== 'abandoned') return;
  await transaction(async (tx) => {
    await lockOrder(tx, id);
    const current = await tx.order.findUniqueOrThrow({
      where: { id },
      include: { payment: true, items: { orderBy: { productId: 'asc' } } },
    });
    const now = new Date();
    if (
      current.status !== 'pending' ||
      current.paymentStatus !== 'unpaid' ||
      current.stockReleasedAt ||
      !current.paymentExpiresAt ||
      current.paymentExpiresAt > now ||
      !current.payment ||
      !['failed', 'abandoned'].includes(current.payment.status) ||
      (current.payment.initLeaseUntil && current.payment.initLeaseUntil > now)
    )
      return;
    await release(tx, current, now);
  });
}

export async function processOrderBatch() {
  const cutoff = new Date(Date.now() - 60000);
  const orders = await prisma.order.findMany({
    where: {
      paymentStatus: 'unpaid',
      status: { in: ['pending', 'cancelled'] },
      OR: [{ reconciledAt: null }, { reconciledAt: { lte: cutoff } }],
      AND: [
        {
          OR: [
            {
              status: 'pending',
              paymentExpiresAt: { not: null },
              payment: { is: null },
            },
            {
              payment: {
                is: {
                  status: {
                    in: ['initializing', 'pending', 'failed', 'abandoned'],
                  },
                },
              },
            },
          ],
        },
      ],
    },
    orderBy: [{ reconciledAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    take: 50,
  });
  let failed = 0;
  for (const order of orders) {
    try {
      await reconcileOrder(order.id);
    } catch {
      failed++;
    } finally {
      await prisma.order.update({
        where: { id: order.id },
        data: { reconciledAt: new Date() },
      });
    }
  }
  return { processed: orders.length, failed };
}
