// Synthetic local fixture only. No environment loading, API calls or live credentials.
import { randomUUID } from 'node:crypto';
import { Webhook } from 'svix';
import { z } from 'zod';
const type = z
  .enum([
    'email.sent',
    'email.delivered',
    'email.delivery_delayed',
    'email.bounced',
    'email.complained',
    'email.failed',
  ])
  .parse(process.argv[2] ?? 'email.delivered');
const eventId = 'msg_' + randomUUID();
const secret = 'whsec_' + Buffer.alloc(32, 7).toString('base64');
const now = new Date();
const body = JSON.stringify({
  type,
  created_at: now.toISOString(),
  data: {
    email_id: 'ec40a2a7-7646-4677-b92a-70c6127bcc01',
    created_at: now.toISOString(),
    from: 'synthetic@example.test',
    to: ['synthetic@example.test'],
    subject: 'Local synthetic webhook',
    ...(type === 'email.bounced' ? { bounce: { type: 'Permanent' } } : {}),
    ...(type === 'email.failed'
      ? { failed: { reason: 'synthetic_failure' } }
      : {}),
  },
});
console.log(
  JSON.stringify(
    {
      webhookBody: body,
      eventId,
      timestamp: String(Math.floor(now.getTime() / 1000)),
      signature: new Webhook(secret).sign(eventId, now, body),
    },
    null,
    2,
  ),
);
