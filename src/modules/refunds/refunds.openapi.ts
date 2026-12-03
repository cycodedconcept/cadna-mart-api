import { z } from 'zod';
import { errorSchema } from '@/lib/errors.js';
import {
  reasonBody,
  listQuery,
  listSchema,
  detailSchema,
} from './refunds.schema.js';
const json = (schema: z.ZodType, io: 'input' | 'output' = 'output') => ({
  'application/json': { schema: z.toJSONSchema(schema, { io }) },
});
const id = {
  name: 'id',
  in: 'path',
  required: true,
  schema: z.toJSONSchema(z.uuid()),
};
const writeHeaders = [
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
];
const operation = (summary: string, schema: z.ZodType) => ({
  tags: ['Payment review'],
  summary,
  security: [{ adminSession: [] }],
  responses: {
    200: {
      description: 'Success',
      content: json(z.object({ success: z.literal(true), data: schema })),
    },
    ...Object.fromEntries(
      [400, 401, 403, 404, 409, 429, 500, 502, 503].map((status) => [
        status,
        { description: 'Request failed', content: json(errorSchema) },
      ]),
    ),
  },
});
export const refundPaths = {
  '/api/v1/admin/payments': {
    get: {
      ...operation(
        'MFA admin payment queue; customer care is read-only',
        listSchema,
      ),
      parameters: Object.entries(listQuery.shape).map(([name, schema]) => ({
        name,
        in: 'query',
        required: false,
        schema: z.toJSONSchema(schema, { io: 'input' }),
      })),
    },
  },
  '/api/v1/admin/payments/{id}': {
    get: {
      ...operation(
        'Payment, order state, refund and latest 50 audit entries',
        detailSchema,
      ),
      parameters: [id],
    },
  },
  '/api/v1/admin/payments/{id}/refund': {
    post: {
      ...operation(
        'Request a full refund of a verified late payment on an expired order',
        detailSchema,
      ),
      description:
        'SUPER_ADMIN or OPERATIONS_LEAD with MFA. Stored amount only; no client amount accepted. One refund per payment. Reuse the same UUID Idempotency-Key and reason for retries. Unknown outcomes retain a stable provider reference. Failed/needs-attention refunds require provider operations intervention; this endpoint never creates a second refund.',
      parameters: [
        id,
        ...writeHeaders,
        {
          name: 'Idempotency-Key',
          in: 'header',
          required: true,
          schema: z.toJSONSchema(z.uuid()),
        },
      ],
      requestBody: { required: true, content: json(reasonBody, 'input') },
    },
  },
  '/api/v1/admin/payments/{id}/refund/verify': {
    post: {
      ...operation(
        'Refresh refund status from Paystack; never initiates a refund',
        detailSchema,
      ),
      parameters: [id, ...writeHeaders],
      requestBody: { required: false, content: json(z.strictObject({})) },
    },
  },
};
