import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma.js';
export const withItems = {
  items: { orderBy: { position: 'asc' as const } },
  shipments: { orderBy: { sellerId: 'asc' as const } },
};
export type StoredOrder = Prisma.OrderGetPayload<{ include: typeof withItems }>;
export const findByKey = (customerId: string, idempotencyKey: string) =>
  prisma.order.findUnique({
    where: { customerId_idempotencyKey: { customerId, idempotencyKey } },
    include: withItems,
  });
export const findOwned = (customerId: string, id: string) =>
  prisma.order.findFirst({ where: { id, customerId }, include: withItems });
export const orderTransaction = <T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
) =>
  prisma.$transaction(work, {
    isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    timeout: 15000,
  });
export const listOwned = (
  customerId: string,
  requestedPage: number,
  pageSize: number,
) =>
  prisma.$transaction(
    async (tx) => {
      const where = { customerId };
      const total = await tx.order.count({ where });
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(requestedPage, pages);
      const orders = await tx.order.findMany({
        where,
        include: withItems,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { orders, total, page, pages };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
