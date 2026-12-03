import { z } from 'zod';
import { errorSchema } from '@/lib/errors.js';
import {
  createBody,
  idempotencyKey,
  listQuery,
  orderSchema,
  orderListSchema,
} from './orders.schema.js';
const json = (schema: z.ZodType, io: 'input' | 'output' = 'output') => ({
  'application/json': {
    schema: z.toJSONSchema(schema, { target: 'draft-2020-12', io }),
  },
});
const response = (schema: z.ZodType, description: string) => ({
  description,
  content: json(z.object({ success: z.literal(true), data: schema })),
});
const errors = (...statuses: number[]) =>
  Object.fromEntries(
    statuses.map((status) => [
      status,
      { description: 'Request failed', content: json(errorSchema) },
    ]),
  );
const common = { tags: ['Orders'], security: [{ customerSession: [] }] };
export const orderPaths = {
  '/api/v1/orders': {
    post: {
      ...common,
      summary: 'Create a pending order and allocate stock atomically',
      description:
        'Authenticated customer only. Recalculates current prices; saves immutable product/contact snapshots. Requires a UUID Idempotency-Key scoped to the customer: identical parsed input replays with 200; changed input returns 409. Item order is significant. New orders require an owned, unexpired delivery quote and matching version. Total is subtotal plus serviceProtectionFee and the quoted deliveryFee. paymentExpiresAt is the server payment deadline (null for legacy orders). After expiry the worker cancels safely releasable orders and records stockReleasedAt; replay keeps the original order. Shipment snapshots are created atomically with stock allocation; payment and fulfilment use separate endpoints.',
      parameters: [
        {
          name: 'X-CADNA-Client',
          in: 'header',
          required: true,
          schema: z.toJSONSchema(z.literal('web')),
        },
        {
          name: 'X-CSRF-Token',
          in: 'header',
          required: true,
          schema: z.toJSONSchema(z.string().regex(/^[a-f0-9]{64}$/)),
        },
        {
          name: 'Idempotency-Key',
          in: 'header',
          required: true,
          schema: z.toJSONSchema(idempotencyKey, { io: 'input' }),
        },
      ],
      requestBody: { required: true, content: json(createBody, 'input') },
      responses: {
        201: response(orderSchema, 'Created'),
        200: response(orderSchema, 'Idempotent replay'),
        ...errors(400, 401, 403, 409, 413, 429, 500),
      },
    },
    get: {
      ...common,
      summary: 'List owned orders, newest first; 20 per page',
      parameters: [
        {
          name: 'page',
          in: 'query',
          required: false,
          schema: z.toJSONSchema(listQuery.shape.page, { io: 'input' }),
        },
      ],
      responses: {
        200: response(
          orderListSchema,
          'Owned orders; out-of-range pages clamp to the last page',
        ),
        ...errors(400, 401, 403, 429, 500),
      },
    },
  },
  '/api/v1/orders/{id}': {
    get: {
      ...common,
      summary:
        'Read an owned order; missing and other-customer orders return 404',
      parameters: [
        {
          name: 'id',
          in: 'path',
          required: true,
          schema: z.toJSONSchema(z.uuid()),
        },
      ],
      responses: {
        200: response(orderSchema, 'Owned order snapshot'),
        ...errors(400, 401, 403, 404, 429, 500),
      },
    },
  },
};
