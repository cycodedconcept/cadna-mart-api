import { z } from 'zod';
import { errorSchema } from '@/lib/errors.js';
import * as s from './seller-orders.schema.js';
const json = (schema: z.ZodType) => ({
  'application/json': { schema: z.toJSONSchema(schema) },
});
const operation = (
  summary: string,
  schema: z.ZodType,
  parameters: object[],
) => ({
  get: {
    tags: ['Seller orders'],
    summary,
    security: [{ sellerSession: [] }],
    parameters,
    description:
      'Active seller only. Historical seller ownership; only own items and shipments. Buyer name, address, city and state are included; email, phone and free-text delivery instructions are excluded. Money is safe integer kobo. Earnings are accounting snapshots, not payouts.',
    responses: {
      200: {
        description: 'Success',
        content: json(z.object({ success: z.literal(true), data: schema })),
      },
      ...Object.fromEntries(
        [400, 401, 403, 404, 409, 429, 500].map((code) => [
          code,
          { description: 'Request failed', content: json(errorSchema) },
        ]),
      ),
    },
  },
});
export const sellerOrderPaths = {
  '/api/v1/seller/orders': operation(
    'List own orders, 20 per page',
    s.listSchema,
    Object.entries(s.query.shape).map(([name, schema]) => ({
      name,
      in: 'query',
      schema: z.toJSONSchema(schema, { io: 'input' }),
    })),
  ),
  '/api/v1/seller/orders/{id}': operation(
    'Read own order without buyer contact information',
    s.orderSchema,
    [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: z.toJSONSchema(z.uuid()),
      },
    ],
  ),
  '/api/v1/seller/earnings': operation(
    'Paid active-order earnings; paidAt period is from inclusive, to exclusive',
    s.earningsSchema,
    ['from', 'to'].map((name) => ({
      name,
      in: 'query',
      schema: z.toJSONSchema(z.iso.datetime({ offset: true })),
    })),
  ),
};
