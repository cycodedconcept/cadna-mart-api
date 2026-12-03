import { prisma } from '@/lib/prisma.js';
import { withItems } from '@/modules/orders/orders.repository.js';
export const include = { order: { include: withItems }, refund: true } as const;
export const find = (id: string) =>
  prisma.payment.findUnique({ where: { id }, include });
export const audits = (paymentId: string) =>
  prisma.paymentAudit.findMany({
    where: { paymentId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 50,
  });
export {
  transaction,
  lockOrder,
} from '@/modules/payments/payments.repository.js';
export { prisma };
