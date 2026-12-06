import { z } from 'zod';
const empty = z.strictObject({});
const money = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const status = z.enum([
  'pending',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
]);
export const query = z.strictObject({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  status: status.optional(),
});
export const period = z
  .strictObject({
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
  })
  .refine(
    (v) => !v.from || !v.to || Date.parse(v.from) < Date.parse(v.to),
    'from must precede to',
  );
export const listInput = z.object({
  body: empty.optional(),
  params: empty,
  query,
});
export const detailInput = z.object({
  body: empty.optional(),
  query: empty,
  params: z.strictObject({ id: z.uuid().transform((v) => v.toLowerCase()) }),
});
export const earningsInput = z.object({
  body: empty.optional(),
  params: empty,
  query: period,
});
export const totalsSchema = z.strictObject({
  itemTotal: money,
  commission: money,
  sellerAmount: money,
});
export const orderSchema = z.strictObject({
  id: z.uuid(),
  reference: z.string(),
  customer: z.strictObject({
    fullName: z.string(),
    address: z.string(),
    city: z.string(),
    state: z.string(),
  }),
  status,
  createdAt: z.iso.datetime(),
  paidAt: z.iso.datetime().nullable(),
  paymentStatus: z.enum(['unpaid', 'paid']),
  earningsEligible: z.boolean(),
  items: z.array(
    z.strictObject({
      productId: z.uuid(),
      variantId: z.string(),
      name: z.string(),
      quantity: z.number().int().positive(),
      unitPrice: money,
      total: money,
      commission: money,
      sellerAmount: money,
    }),
  ),
  totals: totalsSchema,
  shipments: z.array(
    z.strictObject({
      id: z.uuid(),
      status: z.enum(['pending', 'shipped', 'delivered']),
      pickupAddress: z.string(),
      pickupAt: z.iso.datetime({ offset: true }),
      shippedAt: z.iso.datetime().nullable(),
      deliveredAt: z.iso.datetime().nullable(),
    }),
  ),
});
export const listSchema = z.strictObject({
  orders: z.array(orderSchema),
  total: z.number().int(),
  page: z.number().int(),
  pages: z.number().int(),
});
export const earningsSchema = z.strictObject({
  from: z.iso.datetime().nullable(),
  to: z.iso.datetime().nullable(),
  orderCount: z.number().int().nonnegative(),
  ...totalsSchema.shape,
});
