import { Prisma, type PrismaClient } from '@prisma/client';
import { OperatorError } from '../../lib/operator-target.js';
export async function verifyDatabase(
  tx: Prisma.TransactionClient,
  expected: string,
) {
  const rows = await tx.$queryRaw<
    Array<{ name: string }>
  >`SELECT DATABASE() AS name`;
  if (rows.length !== 1 || rows[0]?.name !== expected)
    throw new OperatorError('TARGET_MISMATCH');
}
export const provisioningTransaction = <T>(
  db: PrismaClient,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
) =>
  db.$transaction(work, {
    isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    timeout: 10000,
    maxWait: 5000,
  });
