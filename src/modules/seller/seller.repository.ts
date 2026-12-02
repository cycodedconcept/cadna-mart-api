import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma.js';
export const include = {
  seller: true,
  images: { orderBy: { position: 'asc' as const } },
  specifications: true,
};
export type ProductRecord = Prisma.ProductGetPayload<{
  include: typeof include;
}>;
export const product = (id: string, sellerId?: string) =>
  prisma.product.findFirst({
    where: { id, ...(sellerId ? { sellerId } : {}) },
    include,
  });
export async function transaction<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let retry = 0; ; retry++) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        timeout: 15000,
      });
    } catch (error) {
      if (
        retry < 2 &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2034' ||
          (error.code === 'P2010' && String(error.meta?.code) === '1213'))
      )
        continue;
      throw error;
    }
  }
}
export const lockProduct = (tx: Prisma.TransactionClient, id: string) =>
  tx.$queryRaw(Prisma.sql`SELECT id FROM products WHERE id = ${id} FOR UPDATE`);
export const lockSeller = (tx: Prisma.TransactionClient, id: string) =>
  tx.$queryRaw(Prisma.sql`SELECT id FROM sellers WHERE id = ${id} FOR UPDATE`);
export async function list(where: Prisma.ProductWhereInput, page: number) {
  return prisma.$transaction(
    async (tx) => {
      const total = await tx.product.count({ where });
      const pages = Math.max(1, Math.ceil(total / 20));
      const current = Math.min(page, pages);
      const items = await tx.product.findMany({
        where,
        include,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 20,
        skip: (current - 1) * 20,
      });
      return { items, total, pages, page: current };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
