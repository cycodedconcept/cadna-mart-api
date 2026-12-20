import { z } from 'zod';

export const eventTypes = [
  'email.sent',
  'email.delivered',
  'email.delivery_delayed',
  'email.bounced',
  'email.complained',
  'email.failed',
] as const;
export const webhookHeaders = z.object({
  'svix-id': z
    .string()
    .min(1)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/),
  'svix-timestamp': z.string().regex(/^[1-9][0-9]{0,10}$/),
  'svix-signature': z.string().min(1).max(2048),
});
// Unknown provider fields are stripped, never persisted. Validate only needed contracts.
export const webhookEvent = z
  .object({
    type: z.enum(eventTypes),
    created_at: z.string().datetime({ offset: true }),
    data: z.object({
      email_id: z.string().uuid(),
      created_at: z.string().datetime({ offset: true }),
      from: z.string().min(1).max(512),
      to: z.array(z.string().email().max(254)).min(1).max(50),
      subject: z.string().max(2048),
      bounce: z.object({ type: z.string().max(128) }).optional(),
      failed: z.object({ reason: z.string().max(2048) }).optional(),
    }),
  })
  .superRefine((event, ctx) => {
    if (event.type === 'email.bounced' && !event.data.bounce)
      ctx.addIssue({
        code: 'custom',
        path: ['data', 'bounce'],
        message: 'Bounce details required',
      });
    if (event.type === 'email.failed' && !event.data.failed)
      ctx.addIssue({
        code: 'custom',
        path: ['data', 'failed'],
        message: 'Failure details required',
      });
  });
export type WebhookEvent = z.infer<typeof webhookEvent>;
export function failureCode(event: WebhookEvent): string | null {
  switch (event.type) {
    case 'email.delivery_delayed':
      return 'MAIL_DELIVERY_DELAYED';
    case 'email.bounced':
      return event.data.bounce?.type === 'Temporary'
        ? 'MAIL_BOUNCE_TEMPORARY'
        : event.data.bounce?.type === 'Permanent'
          ? 'MAIL_BOUNCE_PERMANENT'
          : 'MAIL_BOUNCED';
    case 'email.complained':
      return 'MAIL_COMPLAINT';
    case 'email.failed':
      return 'MAIL_DELIVERY_FAILED';
    default:
      return null;
  }
}
