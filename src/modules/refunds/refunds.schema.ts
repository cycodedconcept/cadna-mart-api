import { orderSchema } from '@/modules/orders/orders.schema.js';
import { z } from 'zod';
import {
  paymentSchema,
  transactionId,
} from '@/modules/payments/payments.schema.js';
const empty = z.strictObject({});
export const idParams = z.strictObject({
  id: z.uuid().transform((v) => v.toLowerCase()),
});
export const reasonBody = z.strictObject({
  reason: z.string().trim().min(5).max(500),
});
export const listQuery = z.strictObject({
  status: paymentSchema.shape.status.default('review_required'),
  page: z.coerce.number().int().min(1).max(100000).default(1),
});
export const listInput = z.object({
  body: empty.optional(),
  params: empty,
  query: listQuery,
});
export const detailInput = z.object({
  body: empty.optional(),
  params: idParams,
  query: empty,
});
export const refundInput = detailInput.extend({
  body: reasonBody,
  headers: z.object({
    'idempotency-key': z.uuid().transform((v) => v.toLowerCase()),
  }),
});
export const refundStatus = z.enum([
  'submitting',
  'unknown',
  'pending',
  'processing',
  'needs_attention',
  'failed',
  'processed',
]);
export const refundSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  reason: z.string(),
  status: refundStatus,
  providerId: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  checkedAt: z.iso.datetime().nullable(),
});
export const auditSchema = z.object({
  id: z.uuid(),
  actorId: z.uuid().nullable(),
  action: z.string(),
  note: z.string(),
  createdAt: z.iso.datetime(),
});
export const summarySchema = paymentSchema.extend({
  id: z.uuid(),
  orderStatus: z.string(),
  stockReleasedAt: z.iso.datetime().nullable(),
  refund: refundSchema.nullable(),
});
export const detailSchema = summarySchema.extend({
  order: orderSchema,
  audit: z.array(auditSchema),
});
export const listSchema = z.object({
  payments: z.array(summarySchema),
  total: z.number().int(),
  page: z.number().int(),
  pages: z.number().int(),
});
// Discard unrelated provider fields, including customer/bank details.
export const providerRefundSchema = z.object({
  id: transactionId,
  reference: z.string().min(8).max(64),
  transaction: z
    .union([transactionId, z.object({ id: transactionId })])
    .transform((v) => (typeof v === 'string' ? v : v.id)),
  amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  currency: z.literal('NGN'),
  domain: z.enum(['test', 'live']),
  status: z
    .enum(['pending', 'processing', 'needs-attention', 'failed', 'processed'])
    .transform((v) =>
      v === 'needs-attention' ? ('needs_attention' as const) : v,
    ),
});
export type ProviderRefund = z.infer<typeof providerRefundSchema>;
