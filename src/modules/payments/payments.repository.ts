import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma.js';
export const ownedOrder = (customerId: string, id: string) =>
  prisma.order.findFirst({
    where: { id, customerId },
    include: { payment: true },
  });
export const byReference = (reference: string) =>
  prisma.payment.findUnique({ where: { reference }, include: { order: true } });
export const byOrder = (orderId: string) =>
  prisma.payment.findUniqueOrThrow({ where: { orderId } });
export async function transaction<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        timeout: 10000,
      });
    } catch (error) {
      if (
        attempt < 2 &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2034' ||
          (error.code === 'P2010' && String(error.meta?.code) === '1213'))
      )
        continue;
      throw error;
    }
  }
}
export const lockOrder = (tx: Prisma.TransactionClient, id: string) =>
  tx.$queryRaw(Prisma.sql`SELECT id FROM orders WHERE id = ${id} FOR UPDATE`);
export const releaseClaim = (id: string, initToken: string) =>
  prisma.payment.updateMany({
    where: { id, initToken },
    data: { initToken: null, initLeaseUntil: null },
  });
export const completeInitialization = (
  id: string,
  initToken: string,
  authorizationUrl: string,
) =>
  prisma.$transaction(async (tx) => {
    const result = await tx.payment.updateMany({
      where: { id, initToken, status: { not: 'succeeded' } },
      data: { authorizationUrl, initToken: null, initLeaseUntil: null },
    });
    if (result.count)
      await tx.payment.updateMany({
        where: { id, status: 'initializing' },
        data: { status: 'pending' },
      });
  });
