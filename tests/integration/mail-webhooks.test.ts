import {
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  it,
  expect,
  vi,
} from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { Webhook } from 'svix';
import { createApp } from '@/app.js';
import { env, parseEnv } from '@/config/env.js';
import { prisma } from '@/lib/prisma.js';
import { seal } from '@/modules/auth/auth.crypto.js';
import { logger } from '@/lib/logger.js';
import {
  deliveryDisposition,
  reconcilePendingEvents,
  webhookHealth,
} from '@/modules/mail-webhooks/mail-webhooks.service.js';
import { processMailBatch } from '@/modules/mail/mail.worker.js';
import { migrateTestDatabase, resetTestDatabase } from './database.js';
const path = '/api/v1/webhooks/resend';
const secret = 'whsec_' + Buffer.alloc(32, 7).toString('base64');
const original = { ...env };
const app = createApp({ rateLimit: 1000 });
const messageId = 'ec40a2a7-7646-4677-b92a-70c6127bcc01';
const at = new Date(Date.now() - 10000).toISOString();
const payload = (type = 'email.delivered', time = at, id = messageId) => ({
  type,
  created_at: time,
  data: {
    email_id: id,
    created_at: at,
    from: 'CADNA <synthetic@example.test>',
    to: ['synthetic@example.test'],
    subject: 'Synthetic test',
    bounce: { type: 'Permanent', message: 'private synthetic diagnostic' },
    failed: { reason: 'private synthetic reason' },
  },
});
function signed(
  body = JSON.stringify(payload()),
  id = 'msg_' + randomUUID(),
  timestamp = new Date(),
) {
  return {
    body,
    id,
    headers: {
      'svix-id': id,
      'svix-timestamp': String(Math.floor(timestamp.getTime() / 1000)),
      'svix-signature': new Webhook(secret).sign(id, timestamp, body),
    },
  };
}
const post = (s = signed()) =>
  request(app)
    .post(path)
    .set('Content-Type', 'application/json')
    .set(s.headers)
    .send(s.body);
async function job(
  providerMessageId: string | null = messageId,
  state: 'provider_accepted' | 'ambiguous' = 'provider_accepted',
  category = 'generic',
) {
  const id = randomUUID();
  return prisma.mailJob.create({
    data: {
      id,
      payload: seal('{}', `mail:${id}`),
      state,
      provider: 'resend',
      providerMessageId,
      category,
      expiresAt: new Date(Date.now() + 86400000),
      attempts: 1,
      uncertain: state === 'ambiguous',
    },
  });
}
const evidence = (jobId: string) =>
  prisma.mailDeliveryEvidence.findUniqueOrThrow({ where: { jobId } });
beforeAll(() => migrateTestDatabase());
beforeEach(async () => {
  await resetTestDatabase();
  env.RESEND_WEBHOOK_ENABLED = true;
  env.RESEND_WEBHOOK_SECRET = secret;
});
afterEach(() => {
  expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  vi.clearAllMocks();
  Object.assign(env, original);
  vi.restoreAllMocks();
});
afterAll(async () => {
  await resetTestDatabase();
  await prisma.$disconnect();
});
it('verifies exact bytes and records durable delivery without changing submission state', async () => {
  const j = await job();
  const before = await prisma.mailJob.findUnique({ where: { id: j.id } });
  expect((await post()).status).toBe(200);
  expect((await evidence(j.id)).deliveredAt?.toISOString()).toBe(at);
  expect(await prisma.mailJob.findUnique({ where: { id: j.id } })).toEqual(
    before,
  );
  expect(await prisma.mailWebhookEvent.count()).toBe(1);
});
it.each(['svix-id', 'svix-timestamp', 'svix-signature'])(
  'rejects missing %s',
  async (name) => {
    const s = signed();
    const h: Record<string, string> = { ...s.headers };
    delete h[name];
    expect(
      (
        await request(app)
          .post(path)
          .set('Content-Type', 'application/json')
          .set(h)
          .send(s.body)
      ).status,
    ).toBe(401);
    expect(await prisma.mailWebhookEvent.count()).toBe(0);
  },
);
it.each(['garbage', '0', '1.5', '123junk'])(
  'rejects malformed timestamp %s',
  async (value) => {
    const s = signed();
    s.headers['svix-timestamp'] = value;
    expect((await post(s)).status).toBe(401);
  },
);
it.each([-600000, 600000])(
  'rejects signed timestamp outside tolerance (%s)',
  async (offset) => {
    expect(
      (await post(signed(undefined, undefined, new Date(Date.now() + offset))))
        .status,
    ).toBe(401);
  },
);
it('rejects invalid signature and modified raw bytes', async () => {
  const s = signed();
  s.headers['svix-signature'] = 'v1,invalid';
  expect((await post(s)).status).toBe(401);
  const changed = signed();
  changed.body += ' ';
  expect((await post(changed)).status).toBe(401);
});
it('accepts a rotated signature list containing a valid signature', async () => {
  const s = signed();
  s.headers['svix-signature'] = 'v1,invalid ' + s.headers['svix-signature'];
  expect((await post(s)).status).toBe(200);
});
it('rejects authenticated malformed JSON without persistence', async () => {
  expect((await post(signed('{not json'))).status).toBe(400);
  expect(await prisma.mailWebhookEvent.count()).toBe(0);
});
it.each([
  { type: 'email.delivered' },
  { ...payload(), data: { ...payload().data, email_id: 'invalid' } },
  payload('email.opened'),
])('rejects invalid or unsupported payload', async (body) => {
  expect((await post(signed(JSON.stringify(body)))).status).toBe(400);
});
it('bounds the body and rejects compression and non-JSON media', async () => {
  expect((await post(signed('x'.repeat(65537)))).status).toBe(413);
  expect(
    (await request(app).post(path).set('Content-Type', 'text/plain').send('x'))
      .status,
  ).toBe(415);
  expect(
    (
      await request(app)
        .post(path)
        .set('Content-Type', 'application/json')
        .set('Content-Encoding', 'gzip')
        .send('{}')
    ).status,
  ).toBe(415);
});
it('is disabled by default and requires a valid secret when enabled', async () => {
  const base = {
    ...process.env,
    RESEND_WEBHOOK_ENABLED: undefined,
    RESEND_WEBHOOK_SECRET: '',
  };
  expect(parseEnv(base).RESEND_WEBHOOK_ENABLED).toBe(false);
  expect(() => parseEnv({ ...base, RESEND_WEBHOOK_ENABLED: 'true' })).toThrow(
    'RESEND_WEBHOOK_SECRET',
  );
  expect(() =>
    parseEnv({
      ...base,
      RESEND_WEBHOOK_ENABLED: 'true',
      RESEND_WEBHOOK_SECRET: 'bad',
    }),
  ).toThrow('RESEND_WEBHOOK_SECRET');
  env.RESEND_WEBHOOK_ENABLED = false;
  expect((await post()).status).toBe(404);
  expect(await prisma.mailWebhookEvent.count()).toBe(0);
});
it.each([
  ['email.sent', 'sentAt'],
  ['email.delivery_delayed', 'delayedAt'],
  ['email.bounced', 'bouncedAt'],
  ['email.complained', 'complainedAt'],
  ['email.failed', 'failedAt'],
] as const)('reconciles %s with sanitized metadata', async (type, field) => {
  const j = await job();
  expect((await post(signed(JSON.stringify(payload(type))))).status).toBe(200);
  expect((await evidence(j.id))[field]?.toISOString()).toBe(at);
  const stored = JSON.stringify(await prisma.mailWebhookEvent.findMany());
  expect(stored).not.toContain('private synthetic');
  expect(stored).not.toContain('example.test');
});
it('acknowledges repeated events after recreating the application', async () => {
  await job();
  const s = signed();
  expect((await post(s)).status).toBe(200);
  const restarted = createApp({ rateLimit: 1000 });
  expect(
    (
      await request(restarted)
        .post(path)
        .set('Content-Type', 'application/json')
        .set(s.headers)
        .send(s.body)
    ).status,
  ).toBe(200);
  expect(await prisma.mailWebhookEvent.count()).toBe(1);
});
it('processes concurrent duplicates once', async () => {
  await job();
  const s = signed();
  const results = await Promise.all(Array.from({ length: 5 }, () => post(s)));
  expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
  expect(await prisma.mailWebhookEvent.count()).toBe(1);
  expect(await prisma.mailDeliveryEvidence.count()).toBe(1);
});
it('serializes different concurrent outcomes without losing adverse evidence', async () => {
  const j = await job();
  const results = await Promise.all(
    ['email.delivered', 'email.complained', 'email.bounced'].map((type) =>
      post(signed(JSON.stringify(payload(type)))),
    ),
  );
  expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
  const e = await evidence(j.id);
  expect(e.deliveredAt).not.toBeNull();
  expect(e.bouncedAt).not.toBeNull();
  expect(deliveryDisposition(e)).toBe('complained');
});
it('keeps per-kind maxima and terminal facts despite out-of-order sent/delay events', async () => {
  const j = await job();
  const newer = new Date(Date.now() - 1000).toISOString();
  for (const [type, time] of [
    ['email.delivered', newer],
    ['email.sent', at],
    ['email.delivery_delayed', at],
    ['email.delivered', at],
  ])
    expect(
      (await post(signed(JSON.stringify(payload(type, time))))).status,
    ).toBe(200);
  const e = await evidence(j.id);
  expect(e.deliveredAt?.toISOString()).toBe(newer);
  expect(deliveryDisposition(e)).toBe('delivered');
  await post(signed(JSON.stringify(payload('email.bounced'))));
  expect(deliveryDisposition(await evidence(j.id))).toBe(
    'conflicting_terminal_evidence',
  );
});
it('rejects a conflicting authenticated event ID and preserves the first record', async () => {
  await job();
  const s = signed();
  await post(s);
  expect(
    (await post(signed(JSON.stringify(payload('email.bounced')), s.id))).status,
  ).toBe(409);
  expect(await prisma.mailWebhookEvent.count()).toBe(1);
  expect((await prisma.mailWebhookEvent.findFirstOrThrow()).eventType).toBe(
    'email.delivered',
  );
});
it('treats case-distinct authenticated identifiers as distinct', async () => {
  expect((await post(signed(undefined, 'msg_ABC'))).status).toBe(200);
  expect((await post(signed(undefined, 'msg_abc'))).status).toBe(200);
  expect(await prisma.mailWebhookEvent.count()).toBe(2);
});
it('persists unknown messages without creating jobs or calling providers', async () => {
  expect((await post()).status).toBe(200);
  expect(await prisma.mailJob.count()).toBe(0);
  expect(await prisma.mailDeliveryEvidence.count()).toBe(0);
  expect((await webhookHealth()).unmatched).toBe(1);
  expect((await prisma.mailWebhookEvent.findFirstOrThrow()).jobId).toBeNull();
});
it('reconciles an early event after provider ID persistence through bounded worker sweep', async () => {
  const j = await job(null);
  await post();
  await prisma.mailJob.update({
    where: { id: j.id },
    data: { providerMessageId: messageId },
  });
  await prisma.mailWebhookEvent.updateMany({
    data: { nextCheckAt: new Date(0) },
  });
  const send = vi.fn();
  await processMailBatch(send);
  expect(send).not.toHaveBeenCalled();
  expect((await evidence(j.id)).deliveredAt).not.toBeNull();
});
it('preserves ambiguous submission and never guesses unknown provider IDs by recipient', async () => {
  const j = await job(null, 'ambiguous');
  await post();
  await reconcilePendingEvents(new Date(Date.now() + 1000000));
  expect(await prisma.mailDeliveryEvidence.count()).toBe(0);
  await prisma.mailJob.update({
    where: { id: j.id },
    data: { providerMessageId: messageId },
  });
  await reconcilePendingEvents(new Date(Date.now() + 2000000));
  expect((await evidence(j.id)).deliveredAt).not.toBeNull();
  expect(
    (await prisma.mailJob.findUniqueOrThrow({ where: { id: j.id } })).state,
  ).toBe('ambiguous');
});
it('quarantines legacy and non-unique provider ID correlations', async () => {
  await job(messageId, 'ambiguous', 'legacy');
  await post();
  expect(await prisma.mailDeliveryEvidence.count()).toBe(0);
  await job();
  await job();
  await reconcilePendingEvents(new Date(Date.now() + 1000000));
  expect(await prisma.mailDeliveryEvidence.count()).toBe(0);
});
it('rolls back receipt and evidence together on a transaction fault, then accepts provider retry', async () => {
  const j = await job();
  const s = signed();
  const real = prisma.$transaction.bind(prisma);
  const spy = vi.spyOn(prisma, '$transaction').mockImplementationOnce(((
    fn: (tx: unknown) => Promise<unknown>,
    options: unknown,
  ) =>
    real(async (tx) => {
      await fn(tx);
      throw new Error('synthetic private DB failure');
    }, options as never)) as unknown as typeof prisma.$transaction);
  const result = await post(s);
  expect(result.status).toBe(503);
  expect(result.headers['retry-after']).toBe('30');
  expect(JSON.stringify(result.body)).not.toContain('private');
  expect(await prisma.mailWebhookEvent.count()).toBe(0);
  expect(await prisma.mailDeliveryEvidence.count()).toBe(0);
  spy.mockRestore();
  expect((await post(s)).status).toBe(200);
  expect((await evidence(j.id)).deliveredAt).not.toBeNull();
});
it('does not log signatures, secrets, recipients or raw event bodies', async () => {
  const info = vi.spyOn(logger, 'info');
  const warn = vi.spyOn(logger, 'warn');
  const s = signed();
  await post(s);
  s.headers['svix-signature'] = 'private-invalid-signature';
  await post(s);
  const logs = JSON.stringify([info.mock.calls, warn.mock.calls]);
  for (const value of [
    secret,
    'example.test',
    'private-invalid-signature',
    'private synthetic',
  ])
    expect(logs).not.toContain(value);
});
it('preserves helmet, CORS, API rate limiting and unrelated auth controls', async () => {
  const good = await post();
  expect(good.headers['x-content-type-options']).toBe('nosniff');
  expect(good.headers['cache-control']).toBe('no-store');
  expect(
    (
      await request(app)
        .post(path)
        .set('Origin', 'https://untrusted.example')
        .send({})
    ).status,
  ).toBe(403);
  expect((await request(app).get(path)).status).toBe(405);
  expect(
    (
      await request(app)
        .post(path + '/extra')
        .send({})
    ).status,
  ).toBe(403);
  const limited = createApp({ rateLimit: 1 });
  await request(limited).post(path).send({});
  expect((await request(limited).post(path).send({})).status).toBe(429);
});
it('reconciles uppercase UUID representation without guessing another provider', async () => {
  const j = await job(messageId.toUpperCase());
  expect((await post()).status).toBe(200);
  expect((await evidence(j.id)).deliveredAt).not.toBeNull();
});
it('does not correlate SMTP IDs even when the UUID happens to match', async () => {
  const j = await job();
  await prisma.mailJob.update({
    where: { id: j.id },
    data: { provider: 'smtp' },
  });
  await post();
  expect(await prisma.mailDeliveryEvidence.count()).toBe(0);
});
it('accepts an identical durable event with a fresh attempt timestamp', async () => {
  const s = signed(undefined, undefined, new Date(Date.now() - 30000));
  expect((await post(s)).status).toBe(200);
  expect((await post(signed(s.body, s.id, new Date()))).status).toBe(200);
  expect(await prisma.mailWebhookEvent.count()).toBe(1);
});
it('rejects duplicate signature headers', async () => {
  const s = signed();
  expect(
    (
      await request(app)
        .post(path)
        .set('Content-Type', 'application/json')
        .set(s.headers)
        .set({ 'svix-id': [s.id, s.id] })
        .send(s.body)
    ).status,
  ).toBe(401);
});
it('bounds unmatched sweeps and honors shutdown without deleting evidence', async () => {
  await prisma.mailWebhookEvent.createMany({
    data: Array.from({ length: 55 }, (_, i) => ({
      eventId: `msg_fixture_${i}`,
      payloadHash: '1'.repeat(64),
      eventType: 'email.sent',
      providerMessageId: messageId,
      eventAt: new Date(),
      nextCheckAt: new Date(0),
    })),
  });
  expect((await reconcilePendingEvents(new Date(), () => true)).inspected).toBe(
    0,
  );
  expect((await reconcilePendingEvents()).inspected).toBe(50);
  expect((await reconcilePendingEvents()).inspected).toBe(5);
  expect(await prisma.mailWebhookEvent.count()).toBe(55);
});
it('distinguishes a temporary bounce without copying provider diagnostics', async () => {
  const j = await job();
  const body = payload('email.bounced');
  body.data.bounce.type = 'Temporary';
  await post(signed(JSON.stringify(body)));
  expect((await prisma.mailWebhookEvent.findFirstOrThrow()).failureCode).toBe(
    'MAIL_BOUNCE_TEMPORARY',
  );
  expect((await evidence(j.id)).bouncedAt).not.toBeNull();
});
it('keeps complaints even when older delivery evidence arrives later', async () => {
  const j = await job();
  await post(signed(JSON.stringify(payload('email.complained'))));
  await post(
    signed(
      JSON.stringify(
        payload('email.delivered', new Date(Date.now() - 60000).toISOString()),
      ),
    ),
  );
  expect(deliveryDisposition(await evidence(j.id))).toBe('complained');
});
it('exports the new endpoint in OpenAPI with all required signature headers', async () => {
  const local = createApp({ mode: 'development', rateLimit: 1000 });
  const result = await request(local).get('/api/docs/openapi.json');
  expect(result.status).toBe(200);
  const operation = result.body.paths[path].post;
  expect(operation.parameters.map((p: { name: string }) => p.name)).toEqual([
    'svix-id',
    'svix-timestamp',
    'svix-signature',
  ]);
  expect(operation.responses['503']).toBeDefined();
});

it.each(['email.bounced', 'email.failed'])(
  'requires the %s event-specific details',
  async (type) => {
    const body = payload(type);
    const data = { ...body.data, bounce: undefined, failed: undefined };
    expect((await post(signed(JSON.stringify({ ...body, data })))).status).toBe(
      400,
    );
  },
);
