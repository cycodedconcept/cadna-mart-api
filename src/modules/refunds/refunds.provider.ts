import { z } from 'zod';
import { call } from '@/modules/payments/paystack.js';
import { providerRefundSchema } from './refunds.schema.js';
export async function lookup(reference: string) {
  const result = await call(
    `/refund?reference=${encodeURIComponent(reference)}`,
    z.object({
      status: z.literal(true),
      data: z.array(providerRefundSchema).max(1),
    }),
  );
  return result.data[0] ?? null;
}
export async function create(
  reference: string,
  transaction: string,
  amount: bigint,
) {
  return (
    await call(
      '/refund',
      z.object({ status: z.literal(true), data: providerRefundSchema }),
      {
        reference,
        transaction,
        amount: Number(amount),
        currency: 'NGN',
        merchant_note: 'CADNA cancelled-order refund',
      },
    )
  ).data;
}
