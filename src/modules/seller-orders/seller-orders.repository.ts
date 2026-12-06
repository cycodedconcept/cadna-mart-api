import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma.js';
// Explicit projection: never fetch buyer email/phone columns or other sellers' lines.
export const selection = (sellerId: string) =>
  ({
    id: true,
    reference: true,
    fullName: true,
    address: true,
    city: true,
    state: true,
    status: true,
    createdAt: true,
    paidAt: true,
    paymentStatus: true,
    payment: { select: { status: true } },
    items: {
      where: { sellerId },
      orderBy: { position: 'asc' as const },
      select: {
        productId: true,
        variantId: true,
        name: true,
        quantity: true,
        unitPrice: true,
        total: true,
        commission: true,
        sellerAmount: true,
      },
    },
    shipments: {
      where: { sellerId },
      select: {
        id: true,
        status: true,
        snapshot: true,
        shippedAt: true,
        deliveredAt: true,
      },
    },
  }) satisfies Prisma.OrderSelect;
export const owned = (sellerId: string): Prisma.OrderWhereInput => ({
  items: { some: { sellerId } },
});
export const eligible: Prisma.OrderWhereInput = {
  paymentStatus: 'paid',
  status: { in: ['processing', 'shipped', 'delivered'] },
  payment: { is: { status: 'succeeded' } },
};
export const find = (sellerId: string, id: string) =>
  prisma.order.findFirst({
    where: { id, ...owned(sellerId) },
    select: selection(sellerId),
  });
export async function list(
  sellerId: string,
  pageNumber: number,
  status?: Prisma.EnumOrderStatusFilter['equals'],
) {
  return prisma.$transaction(
    async (tx) => {
      const where = { ...owned(sellerId), ...(status ? { status } : {}) };
      const total = await tx.order.count({ where });
      const pages = Math.max(1, Math.ceil(total / 20));
      const page = Math.min(pageNumber, pages);
      const orders = await tx.order.findMany({
        where,
        select: selection(sellerId),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 20,
        skip: (page - 1) * 20,
      });
      return { orders, total, pages, page };
    },
    { isolationLevel: 'RepeatableRead' },
  );
}
export async function earnings(sellerId: string, from?: string, to?: string) {
  const where: Prisma.OrderWhereInput = {
    ...eligible,
    ...owned(sellerId),
    paidAt: {
      not: null,
      ...(from ? { gte: new Date(from) } : {}),
      ...(to ? { lt: new Date(to) } : {}),
    },
  };
  return prisma.$transaction(
    async (tx) => {
      const orderCount = await tx.order.count({ where });
      const totals = await tx.orderItem.aggregate({
        where: { sellerId, order: where },
        _sum: { total: true, commission: true, sellerAmount: true },
      });
      return { orderCount, totals: totals._sum };
    },
    { isolationLevel: 'RepeatableRead' },
  );
}
