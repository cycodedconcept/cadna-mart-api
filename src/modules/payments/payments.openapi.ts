import { z } from 'zod';
import { errorSchema } from '@/lib/errors.js';
import {
  paymentSchema,
  webhookAck,
  webhookSuccess,
} from './payments.schema.js';
const json = (schema: z.ZodType, io: 'input' | 'output' = 'output') => ({
  'application/json': {
    schema: z.toJSONSchema(schema, { target: 'draft-2020-12', io }),
  },
});
const errors = Object.fromEntries(
  [400, 401, 403, 404, 409, 413, 429, 500, 502, 503].map((status) => [
    status,
    { description: 'Request failed', content: json(errorSchema) },
  ]),
);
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
const operation = (summary: string, write = false) => ({
  tags: ['Payments'],
  summary,
  security: [{ customerSession: [] }],
  parameters: [id, ...(write ? writeHeaders : [])],
  ...(write
    ? { requestBody: { required: false, content: json(z.strictObject({})) } }
    : {}),
  responses: {
    200: {
      description: 'Owned payment',
      content: json(
        z.object({ success: z.literal(true), data: paymentSchema }),
      ),
    },
    ...errors,
  },
});
export const paymentPaths = {
  '/api/v1/orders/{id}/payment': {
    post: {
      ...operation(
        'Initialize or reuse one Paystack transaction per order',
        true,
      ),
      description:
        'Uses stored order amount, NGN and contact email. No client amount/reference/callback accepted. Initialization retries retain one reference. Concurrent initialization returns 409. Expired payment windows return 409 ORDER_PAYMENT_EXPIRED. Stock is already allocated by checkout and is not changed.',
    },
    get: operation(
      'Read locally recorded payment status; does not call Paystack',
    ),
  },
  '/api/v1/orders/{id}/payment/verify': {
    post: {
      ...operation(
        'Verify with Paystack and atomically record payment success',
        true,
      ),
      description:
        'Only matching amount, NGN currency, provider mode and reference may settle the order. Success is monotonic and moves pending orders to processing. Success after stock release is recorded as review_required with paidAt, without reviving the cancelled order. Browser redirects are not proof of payment.',
    },
  },
  '/api/v1/webhooks/paystack': {
    post: {
      tags: ['Payments'],
      summary: 'Receive signed Paystack events',
      security: [],
      description:
        'Raw JSON signature checked before parsing. With PAYSTACK_WEBHOOK_SECRET configured, requires timestamped Paystack-Signature (300-second tolerance), with no legacy fallback. Otherwise requires x-paystack-signature HMAC SHA512 using the API key. charge.success is independently verified before the database commit and acknowledgement. Other signed events/unknown references are acknowledged without changes. No browser headers or session required.',
      parameters: [
        {
          name: 'Paystack-Signature',
          in: 'header',
          required: false,
          schema: { type: 'string' },
        },
        {
          name: 'x-paystack-signature',
          in: 'header',
          required: false,
          schema: { type: 'string', pattern: '^[a-f0-9]{128}$' },
        },
      ],
      requestBody: { required: true, content: json(webhookSuccess, 'input') },
      responses: {
        200: {
          description: 'Committed, already processed or ignored event',
          content: json(
            z.object({ success: z.literal(true), data: webhookAck }),
          ),
        },
        ...errors,
      },
    },
  },
};
