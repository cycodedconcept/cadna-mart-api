import { z } from 'zod';
import { quoteBody } from '@/modules/cart/cart.schema.js';
export const money = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const destinationSchema = z.strictObject({
  address: z.string().trim().min(2).max(500),
  city: z.string().trim().min(2).max(120),
  state: z.string().trim().min(2).max(120),
});
export const requestBody = z.strictObject({
  items: quoteBody.shape.items.min(1),
  destination: destinationSchema,
});
export const pricingRules = z.strictObject({
  baseFare: money,
  perKm: money,
  perMinute: money,
  minimumFare: money,
  adjustmentFee: money,
  commissionBps: z.number().int().min(0).max(10000),
  commissionMode: z.enum(['add', 'deduct']),
  adjustmentMode: z.enum(['once', 'per_category']),
  quoteValidityMinutes: z.number().int().min(5).max(1440),
});
export const pricingBody = z.strictObject({
  expectedVersion: z.number().int().min(0).max(2147483646),
  rules: pricingRules,
});
export const routeSchema = z
  .strictObject({
    sellerId: z.uuid().transform((v) => v.toLowerCase()),
    distanceMeters: z.number().int().min(0).max(5000000),
    durationSeconds: z.number().int().min(0).max(604800),
    pickupAt: z.iso.datetime({ offset: true }),
    toll: z.boolean().default(false),
    parking: z.boolean().default(false),
    feeLocation: z
      .enum([
        'none',
        'alaba_international',
        'trade_fair',
        'balogun',
        'idumota',
        'arena',
        'shopping_mall',
      ])
      .default('none'),
  })
  .refine((v) => !(v.toll || v.parking) || v.feeLocation !== 'none', {
    path: ['feeLocation'],
    message: 'Select the applicable toll/parking location',
  });
export const quoteBodyInput = z.strictObject({
  routes: z.array(routeSchema).min(1).max(100),
});
export const assignmentBody = z.strictObject({
  sellerId: z.uuid().transform((v) => v.toLowerCase()),
});
export const shipmentBody = z.strictObject({
  status: z.enum(['shipped', 'delivered']),
  carrier: z.string().trim().min(1).max(120).optional(),
  trackingReference: z.string().trim().min(1).max(120).optional(),
});
const empty = z.strictObject({});
export const idParams = z.strictObject({
  id: z.uuid().transform((v) => v.toLowerCase()),
});
export const input = (
  body: z.ZodType = empty.optional(),
  params: z.ZodType = empty,
  query: z.ZodType = empty,
) => z.object({ body, params, query });
export const queueQuery = z.strictObject({
  page: z
    .string()
    .regex(/^[1-9]\d{0,5}$/)
    .transform(Number)
    .prefault('1'),
});
export const sellerSchema = z.object({
  commissionBps: z.number().int().min(0).max(10000),
  pricingMode: z.enum(['markup', 'included']),
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  pickupAddress: z.string(),
  city: z.string(),
  state: z.string(),
  instructions: z.string(),
  active: z.boolean(),
});
const storedLines = z
  .array(
    z.object({
      productId: z.uuid(),
      variantId: z.literal('default'),
      quantity: z.number().int().min(1).max(999),
    }),
  )
  .min(1)
  .max(100);
export const shipmentSnapshot = z.object({
  sellerId: z.uuid(),
  sellerName: z.string(),
  pickupAddress: z.string(),
  pickupAt: z.iso.datetime({ offset: true }),
  items: storedLines,
  distanceMeters: z.number().int(),
  durationSeconds: z.number().int(),
  peak: z.boolean(),
  toll: z.boolean(),
  parking: z.boolean(),
  feeLocation: z.string(),
  baseFare: money,
  distanceFee: money,
  timeFee: money,
  minimumFare: money,
  adjustment: money,
  fare: money,
  commission: money,
  carrierAmount: money,
  deliveryFee: money,
});
export const quoteSchema = z.object({
  pricingVersion: z.number().int(),
  rules: pricingRules,
  deliveryFee: money,
  shipments: z.array(shipmentSnapshot).min(1),
});
export const requestSchema = z.object({
  id: z.uuid(),
  customerId: z.uuid(),
  items: storedLines,
  destination: destinationSchema,
  version: z.number().int(),
  expiresAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  orderId: z.uuid().nullable(),
  quote: quoteSchema.nullable(),
});
export const shipmentSchema = z.object({
  id: z.uuid(),
  orderId: z.uuid(),
  sellerId: z.uuid(),
  status: z.enum(['pending', 'shipped', 'delivered']),
  snapshot: shipmentSnapshot,
  carrier: z.string().nullable(),
  trackingReference: z.string().nullable(),
  shippedAt: z.iso.datetime().nullable(),
  deliveredAt: z.iso.datetime().nullable(),
});
export type Rules = z.infer<typeof pricingRules>;
export type Route = z.infer<typeof routeSchema>;
export type DeliveryInput = z.infer<typeof requestBody>;
