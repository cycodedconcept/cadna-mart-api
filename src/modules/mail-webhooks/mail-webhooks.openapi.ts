import { z } from 'zod';
import { errorSchema } from '@/lib/errors.js';
import { webhookEvent, webhookHeaders } from './mail-webhooks.schema.js';
const json = (schema: z.ZodType) => ({
  'application/json': {
    schema: z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input' }),
  },
});
export const mailWebhookPaths = {
  '/api/v1/webhooks/resend': {
    post: {
      tags: ['Email webhooks'],
      summary: 'Persist authenticated Resend delivery evidence',
      security: [],
      description:
        'Disabled by default. Svix authentication of the original JSON bytes with a five-minute timestamp tolerance; no browser session or CSRF token required. Maximum 64 KiB; no compressed bodies. Bounced events require data.bounce.type; failed events require data.failed.reason. Persistence and reconciliation are atomic. Delivery means recipient mail-server acceptance, not reading or inbox placement. No outgoing provider requests.',
      parameters: Object.entries(webhookHeaders.shape).map(
        ([name, schema]) => ({
          name,
          in: 'header',
          required: true,
          schema: z.toJSONSchema(schema),
        }),
      ),
      requestBody: { required: true, content: json(webhookEvent) },
      responses: {
        200: {
          description:
            'Durably persisted, including duplicate or unmatched event',
          content: json(z.object({ success: z.literal(true) })),
        },
        ...Object.fromEntries(
          Object.entries({
            400: 'Malformed or unsupported event',
            401: 'Invalid signature, missing headers or stale timestamp',
            404: 'Webhook disabled',
            405: 'Unsupported method',
            409: 'Conflicting authenticated event identifier',
            413: 'Body too large',
            415: 'Unsupported media type or compression',
            429: 'API rate limit exceeded',
            503: 'Retryable persistence failure',
          }).map(([status, description]) => [
            status,
            { description, content: json(errorSchema) },
          ]),
        ),
      },
    },
  },
};
