import { z } from 'zod';
const money = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const paymentReference = z.string().regex(/^CADNAPAY-[0-9a-f-]{36}$/);
export const paymentInput = z.object({
  body: z.strictObject({}).optional(),
  query: z.strictObject({}),
  params: z.strictObject({ id: z.uuid().transform((v) => v.toLowerCase()) }),
});
export const paymentSchema = z.object({
  orderId: z.uuid(),
  reference: paymentReference,
  amount: money,
  currency: z.literal('NGN'),
  status: z.enum([
    'initializing',
    'pending',
    'failed',
    'abandoned',
    'review_required',
    'succeeded',
    'refunded',
  ]),
  authorizationUrl: z.string().url().nullable(),
  paidAt: z.iso.datetime().nullable(),
});
export const checkoutUrl = z
  .string()
  .url()
  .max(2048)
  .refine((value) => {
    const url = new URL(value);
    return (
      url.origin === 'https://checkout.paystack.com' &&
      !url.username &&
      !url.password
    );
  }, 'Expected Paystack checkout URL');
export const initializedSchema = z.object({
  status: z.literal(true),
  data: z.object({
    authorization_url: checkoutUrl,
    reference: paymentReference,
  }),
});
export const transactionId = z.union([
  z.number().int().positive().max(Number.MAX_SAFE_INTEGER).transform(String),
  z
    .string()
    .regex(/^[1-9][0-9]{0,19}$/)
    .refine((v) => BigInt(v) <= 18446744073709551615n),
]);
// Unknown provider fields are intentionally discarded; card/authorization details are never persisted.
export const transactionSchema = z.object({
  id: transactionId,
  reference: z.string().min(1).max(100),
  status: z.enum([
    'success',
    'failed',
    'abandoned',
    'ongoing',
    'pending',
    'processing',
    'queued',
    'reversed',
  ]),
  amount: money,
  currency: z.string().length(3),
  domain: z.enum(['test', 'live']),
  paid_at: z.iso.datetime({ offset: true }).nullable().optional(),
});
export type VerifiedTransaction = z.infer<typeof transactionSchema>;
export const verifiedSchema = z.object({
  status: z.literal(true),
  data: transactionSchema,
});
export const webhookEnvelope = z.object({
  event: z.string().min(1).max(120),
  data: z.unknown(),
});
export const webhookSuccess = z.object({
  event: z.literal('charge.success'),
  data: transactionSchema.extend({ status: z.literal('success') }),
});
export const webhookAck = z.object({ received: z.literal(true) });
