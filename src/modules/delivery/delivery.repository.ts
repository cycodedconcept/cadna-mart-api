import { prisma } from '@/lib/prisma.js';
import { Prisma } from '@prisma/client';
export const transaction = <T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
) =>
  prisma.$transaction(work, {
    isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    timeout: 15000,
  });
export const sellers = () =>
  prisma.seller.findMany({ orderBy: { code: 'asc' } });
export const pricing = () =>
  prisma.deliveryPricing.findUnique({ where: { id: 'default' } });
export const request = (id: string, customerId?: string) =>
  prisma.deliveryRequest.findFirst({
    where: { id, ...(customerId ? { customerId } : {}) },
    include: { order: { select: { id: true } } },
  });
export const queue = (page: number) =>
  prisma.deliveryRequest.findMany({
    where: { order: null },
    include: { order: { select: { id: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    skip: (page - 1) * 20,
    take: 20,
  });
export const createRequest = (
  customerId: string,
  items: Prisma.InputJsonValue,
  destination: Prisma.InputJsonValue,
) =>
  prisma.deliveryRequest.create({
    data: { customerId, items, destination },
    include: { order: { select: { id: true } } },
  });
export const ownedShipments = (id: string, customerId?: string) =>
  prisma.order.findFirst({
    where: { id, ...(customerId ? { customerId } : {}) },
    include: { shipments: { orderBy: { sellerId: 'asc' } } },
  });
export const lockRequest = (tx: Prisma.TransactionClient, id: string) =>
  tx.$queryRaw(
    Prisma.sql`SELECT id FROM delivery_requests WHERE id = ${id} FOR UPDATE`,
  );
