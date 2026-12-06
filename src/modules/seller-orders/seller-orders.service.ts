import { z } from 'zod';
import { AppError } from '@/lib/errors.js';
import { kobo, addKobo } from '@/lib/money.js';
import * as repo from './seller-orders.repository.js';
import * as schema from './seller-orders.schema.js';
const pickup = z.object({
  pickupAddress: z.string(),
  pickupAt: z.iso.datetime({ offset: true }),
});
function present(order: NonNullable<Awaited<ReturnType<typeof repo.find>>>) {
  return schema.orderSchema.parse({
    id: order.id,
    reference: order.reference,
    customer: {
      fullName: order.fullName,
      address: order.address,
      city: order.city,
      state: order.state,
    },
    status: order.status,
    createdAt: order.createdAt.toISOString(),
    paidAt: order.paidAt?.toISOString() ?? null,
    paymentStatus: order.paymentStatus,
    earningsEligible:
      order.paidAt !== null &&
      order.paymentStatus === 'paid' &&
      order.payment?.status === 'succeeded' &&
      ['processing', 'shipped', 'delivered'].includes(order.status),
    items: order.items.map((i) => ({
      productId: i.productId,
      variantId: i.variantId,
      name: i.name,
      quantity: i.quantity,
      unitPrice: kobo(Number(i.unitPrice)),
      total: kobo(Number(i.total)),
      commission: kobo(Number(i.commission)),
      sellerAmount: kobo(Number(i.sellerAmount)),
    })),
    totals: {
      itemTotal: addKobo(...order.items.map((i) => Number(i.total))),
      commission: addKobo(...order.items.map((i) => Number(i.commission))),
      sellerAmount: addKobo(...order.items.map((i) => Number(i.sellerAmount))),
    },
    shipments: order.shipments.map((s) => {
      const p = pickup.parse(s.snapshot);
      return {
        id: s.id,
        status: s.status,
        pickupAddress: p.pickupAddress,
        pickupAt: p.pickupAt,
        shippedAt: s.shippedAt?.toISOString() ?? null,
        deliveredAt: s.deliveredAt?.toISOString() ?? null,
      };
    }),
  });
}
export async function detail(sellerId: string, id: string) {
  const order = await repo.find(sellerId, id);
  if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
  return present(order);
}
export async function list(
  sellerId: string,
  query: z.infer<typeof schema.query>,
) {
  const result = await repo.list(sellerId, query.page, query.status);
  return { ...result, orders: result.orders.map(present) };
}
export async function earnings(
  sellerId: string,
  period: z.infer<typeof schema.period>,
) {
  const result = await repo.earnings(sellerId, period.from, period.to);
  try {
    return schema.earningsSchema.parse({
      from: period.from ? new Date(period.from).toISOString() : null,
      to: period.to ? new Date(period.to).toISOString() : null,
      orderCount: result.orderCount,
      itemTotal: kobo(Number(result.totals.total ?? 0n)),
      commission: kobo(Number(result.totals.commission ?? 0n)),
      sellerAmount: kobo(Number(result.totals.sellerAmount ?? 0n)),
    });
  } catch (error) {
    if (error instanceof RangeError)
      throw new AppError(
        409,
        'Statement totals exceed supported range; select a shorter period',
        'STATEMENT_TOTAL_TOO_LARGE',
      );
    throw error;
  }
}
