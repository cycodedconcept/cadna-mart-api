import { z } from 'zod';
import { shipmentSchema } from '@/modules/delivery/delivery.schema.js';
import { quoteBody, quoteSchema } from '@/modules/cart/cart.schema.js';
import { email } from '@/modules/auth/auth.schema.js';
import { queryFields } from '@/modules/catalogue/catalogue.schema.js';
export const customerBody = z.strictObject({
  fullName: z.string().trim().min(2).max(120),
  email,
  phone: z
    .string()
    .trim()
    .max(32)
    .regex(/^\+?[0-9 ()-]+$/)
    .refine((value) => {
      const digits = value.replace(/\D/g, '');
      return digits.length >= 7 && digits.length <= 15;
    }, 'Phone must contain 7–15 digits'),
  address: z.string().trim().min(2).max(500),
  city: z.string().trim().min(2).max(120),
  state: z.string().trim().min(2).max(120),
  instructions: z.string().trim().max(1000).default(''),
});
export const createBody = z.strictObject({
  deliveryQuoteId: z.uuid().transform((v) => v.toLowerCase()),
  deliveryQuoteVersion: z.number().int().min(1).max(2147483647),
  customer: customerBody,
  items: quoteBody.shape.items.min(1, 'Cart must not be empty'),
});
export const idempotencyKey = z
  .uuid()
  .transform((value) => value.toLowerCase());
const empty = z.strictObject({});
export const createInput = z.object({
  body: createBody,
  query: empty,
  params: empty,
  headers: z.object({ 'idempotency-key': idempotencyKey }),
});
export const listQuery = z.strictObject({ page: queryFields.page });
export const listInput = z.object({
  body: empty.optional(),
  query: listQuery,
  params: empty,
});
export const detailInput = z.object({
  body: empty.optional(),
  query: empty,
  params: z.strictObject({
    id: z.uuid().transform((value) => value.toLowerCase()),
  }),
});
export type CreateOrder = z.infer<typeof createBody>;
export const PAGE_SIZE = 20;
export const orderSchema = quoteSchema.extend({
  id: z.uuid(),
  customerId: z.uuid(),
  reference: z.string(),
  createdAt: z.iso.datetime(),
  status: z.enum([
    'pending',
    'processing',
    'shipped',
    'delivered',
    'cancelled',
  ]),
  deliveryFee: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  shipments: z.array(shipmentSchema),
  paymentStatus: z.enum(['unpaid', 'paid']),
  paidAt: z.iso.datetime().nullable(),
  paymentExpiresAt: z.iso.datetime().nullable(),
  stockReleasedAt: z.iso.datetime().nullable(),
  customer: customerBody,
  delivery: z.object({
    address: z.string(),
    city: z.string(),
    state: z.string(),
  }),
});
export const orderListSchema = z.object({
  orders: z.array(orderSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
});
