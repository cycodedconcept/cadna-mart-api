import { z } from 'zod';
import { errorSchema } from '@/lib/errors.js';
import * as s from './delivery.schema.js';
const json = (schema: z.ZodType, io: 'input' | 'output' = 'output') => ({
  'application/json': {
    schema: z.toJSONSchema(schema, { target: 'draft-2020-12', io }),
  },
});
const entries: [
  string,
  string,
  string,
  z.ZodType | null,
  z.ZodType,
  boolean,
][] = [
  [
    '/delivery/requests',
    'post',
    'Request an operations-priced delivery quote',
    s.requestBody,
    s.requestSchema,
    false,
  ],
  [
    '/delivery/requests/{id}',
    'get',
    'Read an owned delivery request and quote',
    null,
    s.requestSchema,
    false,
  ],
  [
    '/orders/{id}/shipments',
    'get',
    'Track owned order shipments',
    null,
    z.array(s.shipmentSchema),
    false,
  ],
  [
    '/admin/delivery/sellers',
    'get',
    'Read onboarded seller pickup details',
    null,
    z.array(s.sellerSchema),
    true,
  ],
  [
    '/admin/delivery/pricing',
    'get',
    'Read current pricing rules',
    null,
    z.object({ version: z.number(), rules: s.pricingRules }),
    true,
  ],
  [
    '/admin/delivery/pricing',
    'put',
    'Revise pricing with optimistic version checking; operations roles only',
    s.pricingBody,
    z.object({ version: z.number(), rules: s.pricingRules }),
    true,
  ],
  [
    '/admin/delivery/products/{id}/seller',
    'patch',
    'Assign a product to an active seller; operations roles only',
    s.assignmentBody,
    z.object({ productId: z.uuid(), sellerId: z.uuid() }),
    true,
  ],
  [
    '/admin/delivery/requests',
    'get',
    'List unconsumed delivery requests, oldest first, 20 per page',
    null,
    z.object({ requests: z.array(s.requestSchema), page: z.number() }),
    true,
  ],
  [
    '/admin/delivery/requests/{id}/quote',
    'post',
    'Price trusted route estimates; operations roles only',
    s.quoteBodyInput,
    s.requestSchema,
    true,
  ],
  [
    '/admin/delivery/orders/{id}/shipments',
    'get',
    'Read order fulfilment details',
    null,
    z.array(s.shipmentSchema),
    true,
  ],
  [
    '/admin/delivery/shipments/{id}',
    'patch',
    'Record dispatch/delivery; operations roles only',
    s.shipmentBody,
    s.shipmentSchema,
    true,
  ],
];
export const deliveryPaths: Record<string, Record<string, unknown>> = {};
for (const [path, method, summary, body, output, admin] of entries) {
  const parameters: object[] = [];
  if (path.includes('{id}'))
    parameters.push({
      name: 'id',
      in: 'path',
      required: true,
      schema: z.toJSONSchema(z.uuid()),
    });
  if (path === '/admin/delivery/requests')
    parameters.push({
      name: 'page',
      in: 'query',
      schema: z.toJSONSchema(s.queueQuery.shape.page, { io: 'input' }),
    });
  if (body)
    parameters.push(
      {
        name: 'X-CADNA-Client',
        in: 'header',
        required: true,
        schema: { const: 'web' },
      },
      {
        name: 'X-CSRF-Token',
        in: 'header',
        required: true,
        schema: { type: 'string', pattern: '^[a-f0-9]{64}$' },
      },
    );
  (deliveryPaths['/api/v1' + path] ??= {})[method] = {
    tags: ['Delivery'],
    summary,
    security: [admin ? { adminSession: [] } : { customerSession: [] }],
    parameters,
    ...(body
      ? { requestBody: { required: true, content: json(body, 'input') } }
      : {}),
    responses: {
      [path === '/delivery/requests' ? 201 : 200]: {
        description: 'Success',
        content: json(z.object({ success: z.literal(true), data: output })),
      },
      ...Object.fromEntries(
        [400, 401, 403, 404, 409, 413, 429, 500, 503].map((code) => [
          code,
          { description: 'Request failed', content: json(errorSchema) },
        ]),
      ),
    },
  };
}
