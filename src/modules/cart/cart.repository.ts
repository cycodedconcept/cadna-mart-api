import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma.js';
import { visible } from '@/modules/catalogue/catalogue.repository.js';
export const quoteProducts = (ids: string[]) =>
  prisma.$transaction(
    (tx) =>
      tx.product.findMany({
        where: { ...visible, id: { in: ids } },
        select: {
          id: true,
          name: true,
          price: true,
          seller: true,
          stock: true,
          images: {
            orderBy: { position: 'asc' },
            take: 1,
            select: { url: true },
          },
        },
      }),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
