import { randomUUID } from 'node:crypto';
import type { Payment } from '@prisma/client';
import { AppError } from '@/lib/errors.js';
import { kobo } from '@/lib/money.js';
import * as repository from './payments.repository.js';
import * as paystack from './paystack.js';
import type { VerifiedTransaction } from './payments.schema.js';
export function present(payment: Payment) {
  return {
    orderId: payment.orderId,
    reference: payment.reference,
    amount: kobo(Number(payment.amount)),
    currency: payment.currency,
    status: payment.status,
    authorizationUrl: ['succeeded', 'review_required', 'refunded'].includes(
      payment.status,
    )
      ? null
      : payment.authorizationUrl,
    paidAt: payment.paidAt?.toISOString() ?? null,
  };
}
async function owned(customerId: string, id: string) {
  const order = await repository.ownedOrder(customerId, id);
  if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
  return order;
}
export async function read(customerId: string, id: string) {
  const order = await owned(customerId, id);
  if (!order.payment)
    throw new AppError(404, 'Payment not found', 'PAYMENT_NOT_FOUND');
  return present(order.payment);
}
export async function initialize(customerId: string, id: string) {
  await owned(customerId, id);
  const { mode } = paystack.config();
  const token = randomUUID();
  const claim = await repository.transaction(async (tx) => {
    await repository.lockOrder(tx, id);
    const order = await tx.order.findFirstOrThrow({
      where: { id, customerId },
      include: { payment: true },
    });
    if (
      order.payment &&
      ['succeeded', 'refunded'].includes(order.payment.status)
    )
      return { payment: order.payment, email: order.email, claimed: false };
    if (order.status !== 'pending' || order.paymentStatus !== 'unpaid')
      throw new AppError(
        409,
        'Order cannot be paid in its current state',
        'ORDER_NOT_PAYABLE',
      );
    if (order.paymentExpiresAt && order.paymentExpiresAt <= new Date())
      throw new AppError(
        409,
        'Order payment window has expired',
        'ORDER_PAYMENT_EXPIRED',
      );
    if (order.total === 0n)
      throw new AppError(
        409,
        'Zero-total orders do not use Paystack',
        'PAYMENT_NOT_REQUIRED',
      );
    let payment = order.payment;
    if (payment && payment.mode !== mode)
      throw new AppError(
        409,
        'Payment belongs to another provider mode',
        'PAYMENT_MODE_MISMATCH',
      );
    if (payment?.status === 'review_required')
      throw new AppError(
        409,
        'Payment needs manual reconciliation',
        'PAYMENT_REVIEW_REQUIRED',
      );
    if (payment?.authorizationUrl)
      return { payment, email: order.email, claimed: false };
    if (payment?.initLeaseUntil && payment.initLeaseUntil > new Date())
      throw new AppError(
        409,
        'Payment initialization is in progress; retry shortly',
        'PAYMENT_INITIALIZING',
      );
    if (!payment)
      payment = await tx.payment.create({
        data: {
          orderId: id,
          reference: `CADNAPAY-${randomUUID()}`,
          amount: order.total,
          mode,
        },
      });
    payment = await tx.payment.update({
      where: { id: payment.id },
      data: { initToken: token, initLeaseUntil: new Date(Date.now() + 30000) },
    });
    return { payment, email: order.email, claimed: true };
  });
  if (!claim.claimed) return present(claim.payment);
  try {
    const result = await paystack.initialize({
      reference: claim.payment.reference,
      amount: claim.payment.amount,
      email: claim.email,
      orderId: id,
    });
    await repository.completeInitialization(
      claim.payment.id,
      token,
      result.authorization_url,
    );
  } finally {
    await repository.releaseClaim(claim.payment.id, token);
  }
  return present(await repository.byOrder(id));
}
function assertMatch(payment: Payment, data: VerifiedTransaction) {
  if (
    data.reference !== payment.reference ||
    BigInt(data.amount) !== payment.amount ||
    data.currency !== payment.currency ||
    data.domain !== payment.mode ||
    (payment.transactionId !== null && payment.transactionId !== data.id)
  )
    throw new AppError(
      409,
      'Payment details do not match the order',
      'PAYMENT_MISMATCH',
    );
}
export async function apply(payment: Payment, data: VerifiedTransaction) {
  assertMatch(payment, data);
  return repository.transaction(async (tx) => {
    await repository.lockOrder(tx, payment.orderId);
    const order = await tx.order.findUniqueOrThrow({
      where: { id: payment.orderId },
      include: { payment: true },
    });
    const current = order.payment!;
    assertMatch(current, data);
    if (order.total !== current.amount)
      throw new AppError(
        409,
        'Payment details do not match the order',
        'PAYMENT_MISMATCH',
      );
    if (['succeeded', 'refunded'].includes(current.status))
      return present(current);
    if (data.status === 'success') {
      if (!data.paid_at)
        throw new AppError(
          409,
          'Successful payment has no payment timestamp',
          'PAYMENT_MISMATCH',
        );
      if (order.stockReleasedAt) {
        return present(
          await tx.payment.update({
            where: { id: current.id },
            data: {
              status: 'review_required',
              transactionId: data.id,
              paidAt: new Date(data.paid_at),
              authorizationUrl: null,
              initToken: null,
              initLeaseUntil: null,
            },
          }),
        );
      }
      if (order.status !== 'pending' || order.paymentStatus !== 'unpaid')
        throw new AppError(
          409,
          'Payment needs manual reconciliation',
          'PAYMENT_REVIEW_REQUIRED',
        );
      const paidAt = new Date(data.paid_at);
      const updated = await tx.payment.update({
        where: { id: current.id },
        data: {
          status: 'succeeded',
          transactionId: data.id,
          paidAt,
          initToken: null,
          initLeaseUntil: null,
        },
      });
      await tx.order.update({
        where: { id: order.id },
        data: { paymentStatus: 'paid', paidAt, status: 'processing' },
      });
      return present(updated);
    }
    if (current.status === 'review_required' && current.paidAt)
      return present(current);
    const status =
      data.status === 'failed' || data.status === 'abandoned'
        ? data.status
        : data.status === 'reversed'
          ? 'review_required'
          : 'pending';
    return present(
      await tx.payment.update({
        where: { id: current.id },
        data: { status, transactionId: data.id },
      }),
    );
  });
}
export async function verify(customerId: string, id: string) {
  const order = await owned(customerId, id);
  if (!order.payment)
    throw new AppError(404, 'Payment not found', 'PAYMENT_NOT_FOUND');
  if (['succeeded', 'refunded'].includes(order.payment.status))
    return present(order.payment);
  if (order.payment.mode !== paystack.config().mode)
    throw new AppError(
      409,
      'Payment belongs to another provider mode',
      'PAYMENT_MODE_MISMATCH',
    );
  return apply(order.payment, await paystack.verify(order.payment.reference));
}
export async function webhook(data: VerifiedTransaction) {
  const payment = await repository.byReference(data.reference);
  // This Paystack account may also be used by other applications.
  if (!payment) return;
  assertMatch(payment, data);
  if (['succeeded', 'refunded'].includes(payment.status)) return;
  if (payment.mode !== paystack.config().mode)
    throw new AppError(
      409,
      'Payment belongs to another provider mode',
      'PAYMENT_MODE_MISMATCH',
    );
  const verified = await paystack.verify(payment.reference);
  assertMatch(payment, verified);
  if (verified.status !== 'success' || verified.id !== data.id)
    throw new AppError(
      409,
      'Payment is not yet verified successful',
      'PAYMENT_NOT_CONFIRMED',
    );
  await apply(payment, verified);
}
