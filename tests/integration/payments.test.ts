import {
  reconcileOrder,
  processOrderBatch,
} from '@/modules/orders/orders.lifecycle.js';
import { createHmac, randomUUID } from 'node:crypto';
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
import type { Role } from '@prisma/client';
import { createApp } from '@/app.js';
import { env } from '@/config/env.js';
import { prisma } from '@/lib/prisma.js';
import { newSession } from '@/modules/auth/auth.session.js';
import * as repository from '@/modules/payments/payments.repository.js';
import { paymentSchema } from '@/modules/payments/payments.schema.js';
import { migrateTestDatabase, resetTestDatabase } from './database.js';
const app = createApp({ rateLimit: 10000 });
const secret = 'sk_test_fixtureOnlyNotARealKey';
const signingSecret = 'whsec_fixtureOnlyNotARealKey';
const originalConfig = {
  secret: env.PAYSTACK_SECRET_KEY,
  callback: env.PAYSTACK_CALLBACK_URL,
  webhook: env.PAYSTACK_WEBHOOK_SECRET,
};
const fetchMock = vi.fn<typeof fetch>();
let migrated = false;
beforeAll(() => {
  migrateTestDatabase();
  migrated = true;
});
beforeEach(async () => {
  await resetTestDatabase();
  env.PAYSTACK_SECRET_KEY = secret;
  env.PAYSTACK_CALLBACK_URL = 'http://localhost:5173/payment-return';
  env.PAYSTACK_WEBHOOK_SECRET = undefined;
  fetchMock.mockReset();
  fetchMock.mockRejectedValue(new Error('Unexpected external request'));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  env.PAYSTACK_SECRET_KEY = originalConfig.secret;
  env.PAYSTACK_CALLBACK_URL = originalConfig.callback;
  env.PAYSTACK_WEBHOOK_SECRET = originalConfig.webhook;
});
afterAll(async () => {
  try {
    if (migrated) await resetTestDatabase();
  } finally {
    await prisma.$disconnect();
  }
});
async function login(role: Role = 'CUSTOMER') {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      fullName: 'Customer',
      passwordHash: 'unused fixture',
      role,
    },
  });
  const session = newSession(user, role !== 'CUSTOMER');
  await prisma.session.create({ data: session.data });
  return {
    user,
    cookie: `cadna_customer=${session.raw}`,
    csrf: session.data.csrfToken,
    raw: session.raw,
  };
}
type Login = Awaited<ReturnType<typeof login>>;
async function fixture(amount = 12345n) {
  const auth = await login();
  const order = await prisma.order.create({
    data: {
      customerId: auth.user.id,
      reference: `CADNA-${randomUUID()}`,
      idempotencyKey: randomUUID(),
      requestHash: 'a'.repeat(64),
      fullName: 'Ada Okafor',
      email: 'delivery@example.test',
      phone: '+2348012345678',
      address: '12 Market Road',
      city: 'Ikeja',
      state: 'Lagos',
      instructions: '',
      subtotal: amount,
      total: amount,
    },
  });
  return { auth, order };
}
const send = (
  auth: Login,
  id: string,
  endpoint: 'initialize' | 'verify' | 'read' = 'initialize',
  body: object = {},
) => {
  const path = `/api/v1/orders/${id}/payment${endpoint === 'verify' ? '/verify' : ''}`;
  const req =
    endpoint === 'read' ? request(app).get(path) : request(app).post(path);
  return req
    .set('Cookie', auth.cookie)
    .set('X-CADNA-Client', 'web')
    .set('X-CSRF-Token', auth.csrf)
    .send(body);
};
const response = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
function mockInitialize() {
  fetchMock.mockImplementationOnce(async (_url, options) => {
    const payload = JSON.parse(options!.body as string) as {
      reference: string;
    };
    return response({
      status: true,
      data: {
        authorization_url: 'https://checkout.paystack.com/fixture',
        access_code: 'sensitive-not-persisted',
        reference: payload.reference,
      },
    });
  });
}
async function initialized() {
  const f = await fixture();
  mockInitialize();
  const result = await send(f.auth, f.order.id);
  expect(result.status).toBe(200);
  return {
    ...f,
    payment: result.body.data as { reference: string; amount: number },
    result,
  };
}
const verified = (
  reference: string,
  changes: Record<string, unknown> = {},
) => ({
  id: 123456,
  reference,
  amount: 12345,
  currency: 'NGN',
  domain: 'test',
  status: 'success',
  paid_at: '2026-11-29T10:00:00.000Z',
  ...changes,
});
const mockVerify = (reference: string, changes: Record<string, unknown> = {}) =>
  fetchMock.mockResolvedValueOnce(
    response({ status: true, data: verified(reference, changes) }),
  );
function signed(
  body: object,
  options: {
    modern?: boolean;
    time?: number;
    raw?: string;
    signature?: string;
  } = {},
) {
  const raw = options.raw ?? JSON.stringify(body);
  const time = options.time ?? Math.floor(Date.now() / 1000);
  const hash = createHmac('sha512', options.modern ? signingSecret : secret)
    .update(options.modern ? time + '.' + raw : raw)
    .digest('hex');
  return request(app)
    .post('/api/v1/webhooks/paystack')
    .set('Content-Type', 'application/json')
    .set(
      options.modern ? 'Paystack-Signature' : 'x-paystack-signature',
      options.signature ??
        (options.modern ? `t=${time},v1=whk_fixture:${hash}` : hash),
    )
    .send(raw);
}
it('initializes from stored order money/contact and reuses a stable transaction without another provider call', async () => {
  const f = await initialized();
  expect(paymentSchema.safeParse(f.result.body.data).success).toBe(true);
  const [url, options] = fetchMock.mock.calls[0]!;
  expect(url).toBe('https://api.paystack.co/transaction/initialize');
  const payload = JSON.parse(options!.body as string);
  expect(payload).toMatchObject({
    amount: '12345',
    currency: 'NGN',
    email: f.order.email,
    reference: f.payment.reference,
    callback_url: env.PAYSTACK_CALLBACK_URL,
  });
  expect(JSON.parse(payload.metadata)).toEqual({ orderId: f.order.id });
  expect(options!.redirect).toBe('error');
  expect((options!.headers as Record<string, string>).Authorization).toBe(
    `Bearer ${secret}`,
  );
  const replay = await send(f.auth, f.order.id);
  expect(replay.body).toEqual(f.result.body);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const read = await send(f.auth, f.order.id, 'read');
  expect(read.body).toEqual(replay.body);
  expect(read.headers['cache-control']).toBe('no-store');
  const stored = await prisma.payment.findFirstOrThrow();
  expect(
    JSON.stringify(stored, (_key, value: unknown) =>
      typeof value === 'bigint' ? String(value) : value,
    ),
  ).not.toContain('sensitive-not-persisted');
  expect(await prisma.payment.count()).toBe(1);
});
it('serializes simultaneous initialization requests without duplicate provider calls', async () => {
  const f = await fixture();
  let release!: () => void;
  let started!: () => void;
  const waiting = new Promise<void>((resolve) => {
    started = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  fetchMock.mockImplementationOnce(async (_url, options) => {
    started();
    await gate;
    return response({
      status: true,
      data: {
        reference: JSON.parse(options!.body as string).reference,
        authorization_url: 'https://checkout.paystack.com/fixture',
      },
    });
  });
  const first = send(f.auth, f.order.id).then((r) => r);
  await waiting;
  let second;
  try {
    second = await send(f.auth, f.order.id);
  } finally {
    release();
  }
  expect(second.status).toBe(409);
  expect(second.body.code).toBe('PAYMENT_INITIALIZING');
  expect((await first).status).toBe(200);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(await prisma.payment.count()).toBe(1);
});
it('retains its reference across an uncertain initialization failure and recovers expired claims', async () => {
  const f = await fixture();
  fetchMock.mockRejectedValueOnce(new Error('secret provider credentials'));
  const failed = await send(f.auth, f.order.id);
  expect(failed.status).toBe(502);
  expect(JSON.stringify(failed.body)).not.toContain('secret');
  const pending = await prisma.payment.findFirstOrThrow();
  expect(pending.initToken).toBeNull();
  await prisma.payment.update({
    where: { id: pending.id },
    data: { initToken: randomUUID(), initLeaseUntil: new Date(0) },
  });
  mockInitialize();
  const retry = await send(f.auth, f.order.id);
  expect(retry.status).toBe(200);
  expect(retry.body.data.reference).toBe(pending.reference);
  expect(await prisma.payment.count()).toBe(1);
});
it('settles a verified payment and advances the order once without changing stock', async () => {
  const f = await initialized();
  const product = await prisma.product.create({
    data: {
      name: 'Product',
      description: '',
      price: 12345n,
      originalPrice: 12345n,
      stock: 7,
      category: { create: { name: 'Category', image: '' } },
    },
  });
  mockVerify(f.payment.reference);
  const result = await send(f.auth, f.order.id, 'verify');
  expect(result.status).toBe(200);
  expect(result.body.data).toMatchObject({
    status: 'succeeded',
    authorizationUrl: null,
    paidAt: '2026-11-29T10:00:00.000Z',
  });
  const order = await prisma.order.findUniqueOrThrow({
    where: { id: f.order.id },
  });
  expect(order.paymentStatus).toBe('paid');
  expect(order.status).toBe('processing');
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: product.id } }))
      .stock,
  ).toBe(7);
  expect((await send(f.auth, f.order.id, 'verify')).body).toEqual(result.body);
  expect((await send(f.auth, f.order.id)).body).toEqual(result.body);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const details = await request(app)
    .get(`/api/v1/orders/${f.order.id}`)
    .set('Cookie', f.auth.cookie);
  expect(details.body.data).toMatchObject({
    paymentStatus: 'paid',
    status: 'processing',
    paidAt: result.body.data.paidAt,
  });
});
it.each([
  'failed',
  'abandoned',
  'pending',
  'ongoing',
  'processing',
  'queued',
  'reversed',
])('records verified %s without marking the order paid', async (status) => {
  const f = await initialized();
  mockVerify(f.payment.reference, { status, paid_at: null });
  const result = await send(f.auth, f.order.id, 'verify');
  expect(result.status).toBe(200);
  expect(result.body.data.status).toBe(
    ['failed', 'abandoned'].includes(status)
      ? status
      : status === 'reversed'
        ? 'review_required'
        : 'pending',
  );
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: f.order.id } }))
      .paymentStatus,
  ).toBe('unpaid');
  mockVerify(f.payment.reference);
  expect((await send(f.auth, f.order.id, 'verify')).body.data.status).toBe(
    'succeeded',
  );
});
it.each([
  { amount: 1 },
  { amount: 12346 },
  { currency: 'USD' },
  { domain: 'live' },
  { reference: 'wrong-reference' },
  { paid_at: null },
])('rejects inconsistent verified payment %#', async (change) => {
  const f = await initialized();
  mockVerify(f.payment.reference, change);
  const result = await send(f.auth, f.order.id, 'verify');
  expect(result.status).toBe(409);
  expect(result.body.code).toBe('PAYMENT_MISMATCH');
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: f.order.id } }))
      .paymentStatus,
  ).toBe('unpaid');
});
it('accepts exact uint64 IDs as strings and rejects imprecise numeric IDs', async () => {
  const f = await initialized();
  mockVerify(f.payment.reference, { id: Number.MAX_SAFE_INTEGER + 1 });
  expect((await send(f.auth, f.order.id, 'verify')).status).toBe(502);
  mockVerify(f.payment.reference, { id: '18446744073709551615' });
  expect((await send(f.auth, f.order.id, 'verify')).status).toBe(200);
  expect((await prisma.payment.findFirstOrThrow()).transactionId).toBe(
    '18446744073709551615',
  );
});
it.each([
  { status: false, data: {} },
  { status: true, data: {} },
  {
    status: true,
    data: {
      authorization_url: 'https://evil.example/checkout',
      reference: 'bad',
    },
  },
])('sanitizes malformed initialize response %#', async (data) => {
  const f = await fixture();
  fetchMock.mockResolvedValueOnce(response(data));
  expect((await send(f.auth, f.order.id)).status).toBe(502);
});
it('rejects wrong initialization reference and malformed provider JSON/HTTP failures', async () => {
  const f = await fixture();
  fetchMock.mockResolvedValueOnce(
    response({
      status: true,
      data: {
        authorization_url: 'https://checkout.paystack.com/fixture',
        reference: `CADNAPAY-${randomUUID()}`,
      },
    }),
  );
  expect((await send(f.auth, f.order.id)).status).toBe(502);
  fetchMock.mockResolvedValueOnce(new Response('{'));
  expect((await send(f.auth, f.order.id)).status).toBe(502);
  fetchMock.mockResolvedValueOnce(response({ secret: 'hidden' }, 500));
  const result = await send(f.auth, f.order.id);
  expect(result.status).toBe(502);
  expect(JSON.stringify(result.body)).not.toContain('hidden');
});
it('does not allow one provider transaction to settle two orders', async () => {
  const a = await initialized();
  const b = await initialized();
  mockVerify(a.payment.reference);
  expect((await send(a.auth, a.order.id, 'verify')).status).toBe(200);
  mockVerify(b.payment.reference);
  expect((await send(b.auth, b.order.id, 'verify')).status).toBe(500);
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: b.order.id } }))
      .paymentStatus,
  ).toBe('unpaid');
});
it('rejects zero totals, cancelled orders and changed provider mode', async () => {
  const free = await fixture(0n);
  expect((await send(free.auth, free.order.id)).body.code).toBe(
    'PAYMENT_NOT_REQUIRED',
  );
  const cancelled = await fixture();
  await prisma.order.update({
    where: { id: cancelled.order.id },
    data: { status: 'cancelled' },
  });
  expect((await send(cancelled.auth, cancelled.order.id)).body.code).toBe(
    'ORDER_NOT_PAYABLE',
  );
  const f = await initialized();
  env.PAYSTACK_SECRET_KEY = 'sk_live_fixtureOnly';
  expect((await send(f.auth, f.order.id)).body.code).toBe(
    'PAYMENT_MODE_MISMATCH',
  );
  expect((await send(f.auth, f.order.id, 'verify')).status).toBe(409);
});
it('keeps success monotonic when concurrent verification returns a stale failure', async () => {
  const f = await initialized();
  let release!: () => void;
  let started!: () => void;
  const waiting = new Promise<void>((r) => {
    started = r;
  });
  const gate = new Promise<void>((r) => {
    release = r;
  });
  fetchMock.mockImplementationOnce(async () => {
    started();
    await gate;
    return response({
      status: true,
      data: verified(f.payment.reference, { status: 'failed', paid_at: null }),
    });
  });
  const stale = send(f.auth, f.order.id, 'verify').then((r) => r);
  await waiting;
  mockVerify(f.payment.reference);
  let success;
  try {
    success = await send(f.auth, f.order.id, 'verify');
  } finally {
    release();
  }
  expect(success.status).toBe(200);
  expect((await stale).body.data.status).toBe('succeeded');
});
it('does not let initialization overwrite a webhook that settles during the provider request', async () => {
  const f = await fixture();
  let release!: () => void;
  let started!: () => void;
  const waiting = new Promise<void>((r) => {
    started = r;
  });
  const gate = new Promise<void>((r) => {
    release = r;
  });
  fetchMock.mockImplementationOnce(async (_url, options) => {
    started();
    await gate;
    return response({
      status: true,
      data: {
        reference: JSON.parse(options!.body as string).reference,
        authorization_url: 'https://checkout.paystack.com/fixture',
      },
    });
  });
  const initializing = send(f.auth, f.order.id).then((r) => r);
  await waiting;
  const payment = await prisma.payment.findFirstOrThrow();
  mockVerify(payment.reference);
  let webhook;
  try {
    webhook = await signed({
      event: 'charge.success',
      data: verified(payment.reference),
    });
  } finally {
    release();
  }
  expect(webhook.status).toBe(200);
  expect((await initializing).body.data.status).toBe('succeeded');
});
it('validates a legacy signature over exact raw bytes and ignores duplicate success delivery', async () => {
  const f = await initialized();
  const event = {
    event: 'charge.success',
    data: verified(f.payment.reference),
  };
  mockVerify(f.payment.reference);
  const raw = JSON.stringify(event, null, 2);
  const result = await signed(event, { raw });
  expect(result.status).toBe(200);
  expect(result.body.data.received).toBe(true);
  const again = await signed(event);
  expect(again.status).toBe(200);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: f.order.id } }))
      .paymentStatus,
  ).toBe('paid');
});
it('verifies timestamped modern signatures and accepts a matching rotated signature', async () => {
  const f = await initialized();
  env.PAYSTACK_WEBHOOK_SECRET = signingSecret;
  const event = {
    event: 'charge.success',
    data: verified(f.payment.reference),
  };
  mockVerify(f.payment.reference);
  const time = Math.floor(Date.now() / 1000);
  const raw = JSON.stringify(event);
  const hash = createHmac('sha512', signingSecret)
    .update(time + '.' + raw)
    .digest('hex');
  const result = await signed(event, {
    modern: true,
    signature: `t=${time},v1=whk_old:${'0'.repeat(128)},v1=whk_current:${hash},ignored=value`,
  });
  expect(result.status).toBe(200);
});
it.each([-301, 301])(
  'rejects modern timestamp offset %s without legacy downgrade',
  async (offset) => {
    env.PAYSTACK_WEBHOOK_SECRET = signingSecret;
    expect(
      (
        await signed(
          { event: 'other', data: {} },
          { modern: true, time: Math.floor(Date.now() / 1000) + offset },
        )
      ).status,
    ).toBe(401);
    expect((await signed({ event: 'other', data: {} })).status).toBe(401);
  },
);
it.each(['', 'invalid', 'a'.repeat(127), '0'.repeat(128)])(
  'rejects invalid legacy signatures %#',
  async (signature) => {
    expect(
      (await signed({ event: 'other', data: {} }, { signature })).status,
    ).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  },
);
it('rejects missing signatures, tampered bodies and malformed signed JSON', async () => {
  expect(
    (
      await request(app)
        .post('/api/v1/webhooks/paystack')
        .send({ event: 'other' })
    ).status,
  ).toBe(401);
  const hash = createHmac('sha512', secret)
    .update('{"event":"original","data":{}}')
    .digest('hex');
  expect(
    (await signed({ event: 'changed', data: {} }, { signature: hash })).status,
  ).toBe(401);
  expect((await signed({}, { raw: '{' })).status).toBe(400);
});
it.each([
  { event: 'charge.success', data: {} },
  { event: 'charge.success', data: verified('x', { amount: -1 }) },
  { data: {} },
])('rejects malformed signed event %#', async (event) => {
  expect((await signed(event)).status).toBe(400);
  expect(fetchMock).not.toHaveBeenCalled();
});
it('acknowledges unsupported events and unknown references without provider calls or mutations', async () => {
  expect((await signed({ event: 'transfer.success', data: {} })).status).toBe(
    200,
  );
  expect(
    (await signed({ event: 'charge.success', data: verified('unknown') }))
      .status,
  ).toBe(200);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await prisma.payment.count()).toBe(0);
});
it('requires webhook amount/id to match independent provider verification', async () => {
  const f = await initialized();
  expect(
    (
      await signed({
        event: 'charge.success',
        data: verified(f.payment.reference, { amount: 1 }),
      })
    ).status,
  ).toBe(409);
  mockVerify(f.payment.reference, { id: 987654 });
  expect(
    (
      await signed({
        event: 'charge.success',
        data: verified(f.payment.reference),
      })
    ).status,
  ).toBe(409);
  mockVerify(f.payment.reference, { status: 'pending', paid_at: null });
  expect(
    (
      await signed({
        event: 'charge.success',
        data: verified(f.payment.reference),
      })
    ).status,
  ).toBe(409);
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: f.order.id } }))
      .paymentStatus,
  ).toBe('unpaid');
});
it('returns a retryable failure when webhook verification is unavailable, then processes a retry', async () => {
  const f = await initialized();
  const event = {
    event: 'charge.success',
    data: verified(f.payment.reference),
  };
  expect((await signed(event)).status).toBe(502);
  mockVerify(f.payment.reference);
  expect((await signed(event)).status).toBe(200);
});
it('atomically rolls back settlement when updating the order fails', async () => {
  const f = await initialized();
  mockVerify(f.payment.reference);
  const original = repository.transaction;
  vi.spyOn(repository, 'transaction').mockImplementationOnce((work) =>
    original(async (tx) => {
      vi.spyOn(tx.order, 'update').mockImplementationOnce(() => {
        throw new Error('private details');
      });
      return work(tx);
    }),
  );
  const result = await send(f.auth, f.order.id, 'verify');
  expect(result.status).toBe(500);
  expect((await prisma.payment.findFirstOrThrow()).status).toBe('pending');
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: f.order.id } }))
      .paymentStatus,
  ).toBe('unpaid');
});
it.each(['initialize', 'verify', 'read'] as const)(
  'enforces ownership, auth, role and validation for %s',
  async (endpoint) => {
    const f = await initialized();
    const other = await login();
    expect((await send(other, f.order.id, endpoint)).status).toBe(404);
    expect((await send(other, randomUUID(), endpoint)).status).toBe(404);
    const admin = await login('SUPER_ADMIN');
    expect((await send(admin, f.order.id, endpoint)).status).toBe(403);
    const path = `/api/v1/orders/${f.order.id}/payment${endpoint === 'verify' ? '/verify' : ''}`;
    const req =
      endpoint === 'read'
        ? request(app).get(path)
        : request(app).post(path).set('X-CADNA-Client', 'web');
    expect((await req).status).toBe(401);
    expect((await send(f.auth, 'bad', endpoint)).status).toBe(400);
    expect(
      (await send(f.auth, f.order.id, endpoint, { amount: 1 })).status,
    ).toBe(400);
    const query =
      endpoint === 'read'
        ? request(app).get(path + '?extra=1')
        : request(app).post(path + '?extra=1');
    expect(
      (
        await query
          .set('Cookie', f.auth.cookie)
          .set('X-CADNA-Client', 'web')
          .set('X-CSRF-Token', f.auth.csrf)
          .send({})
      ).status,
    ).toBe(400);
  },
);
it.each(['initialize', 'verify'] as const)(
  'requires client/CSRF headers for %s',
  async (endpoint) => {
    const f = await fixture();
    const path = `/api/v1/orders/${f.order.id}/payment${endpoint === 'verify' ? '/verify' : ''}`;
    expect(
      (await request(app).post(path).set('Cookie', f.auth.cookie).send({}))
        .status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(path)
          .set('Cookie', f.auth.cookie)
          .set('X-CADNA-Client', 'web')
          .send({})
      ).status,
    ).toBe(403);
  },
);
it('reports missing payment and disabled configuration without creating records', async () => {
  const f = await fixture();
  expect((await send(f.auth, f.order.id, 'read')).status).toBe(404);
  expect((await send(f.auth, f.order.id, 'verify')).status).toBe(404);
  env.PAYSTACK_SECRET_KEY = undefined;
  env.PAYSTACK_CALLBACK_URL = undefined;
  expect((await send(f.auth, f.order.id)).status).toBe(503);
  expect((await signed({ event: 'other', data: {} })).status).toBe(503);
  expect(await prisma.payment.count()).toBe(0);
});
it.each(['initialize', 'verify', 'read'] as const)(
  'sanitizes database errors for %s',
  async (endpoint) => {
    const f = await fixture();
    vi.spyOn(repository, 'ownedOrder').mockRejectedValueOnce(
      new Error('secret credentials'),
    );
    const result = await send(f.auth, f.order.id, endpoint);
    expect(result.status).toBe(500);
    expect(result.body).toEqual({
      success: false,
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
      fieldErrors: {},
    });
  },
);
it('sanitizes webhook database errors and rejects unexpected query inputs', async () => {
  vi.spyOn(repository, 'byReference').mockRejectedValueOnce(
    new Error('secret'),
  );
  const result = await signed({
    event: 'charge.success',
    data: verified('unknown'),
  });
  expect(result.status).toBe(500);
  expect(JSON.stringify(result.body)).not.toContain('secret');
  expect(
    (await signed({ event: 'other', data: {} }).query({ extra: 1 })).status,
  ).toBe(400);
});
it('exposes secured payment endpoints and a public signed webhook in OpenAPI', async () => {
  const result = await request(createApp({ mode: 'development' })).get(
    '/api/docs/openapi.json',
  );
  const paths = result.body.paths;
  expect(paths['/api/v1/orders/{id}/payment'].post.security).toEqual([
    { customerSession: [] },
  ]);
  expect(
    paths['/api/v1/orders/{id}/payment'].get.responses['404'],
  ).toBeDefined();
  expect(
    paths['/api/v1/orders/{id}/payment/verify'].post.responses['502'],
  ).toBeDefined();
  expect(paths['/api/v1/webhooks/paystack'].post.security).toEqual([]);
});
it('handles simultaneous valid webhook deliveries without duplicate settlement', async () => {
  const f = await initialized();
  const event = {
    event: 'charge.success',
    data: verified(f.payment.reference),
  };
  fetchMock.mockImplementation(async () =>
    response({ status: true, data: verified(f.payment.reference) }),
  );
  const results = await Promise.all([signed(event), signed(event)]);
  expect(results.map((r) => r.status)).toEqual([200, 200]);
  expect(await prisma.payment.count({ where: { status: 'succeeded' } })).toBe(
    1,
  );
  expect(await prisma.order.count({ where: { paymentStatus: 'paid' } })).toBe(
    1,
  );
});
it('preserves the checkout URL if verification finishes while initialization is in progress', async () => {
  const f = await fixture();
  let release!: () => void;
  let started!: () => void;
  const waiting = new Promise<void>((r) => {
    started = r;
  });
  const gate = new Promise<void>((r) => {
    release = r;
  });
  fetchMock.mockImplementationOnce(async (_url, options) => {
    started();
    await gate;
    return response({
      status: true,
      data: {
        reference: JSON.parse(options!.body as string).reference,
        authorization_url: 'https://checkout.paystack.com/fixture',
      },
    });
  });
  const initializing = send(f.auth, f.order.id).then((r) => r);
  await waiting;
  const payment = await prisma.payment.findFirstOrThrow();
  mockVerify(payment.reference, { status: 'pending', paid_at: null });
  try {
    expect((await send(f.auth, f.order.id, 'verify')).status).toBe(200);
  } finally {
    release();
  }
  expect((await initializing).body.data.authorizationUrl).toBe(
    'https://checkout.paystack.com/fixture',
  );
});
it('does not settle a cancelled order or an order whose saved total no longer matches', async () => {
  const f = await initialized();
  await prisma.order.update({
    where: { id: f.order.id },
    data: { status: 'cancelled' },
  });
  mockVerify(f.payment.reference);
  expect((await send(f.auth, f.order.id, 'verify')).body.code).toBe(
    'PAYMENT_REVIEW_REQUIRED',
  );
  await prisma.order.update({
    where: { id: f.order.id },
    data: { status: 'pending', total: 100n },
  });
  mockVerify(f.payment.reference);
  expect((await send(f.auth, f.order.id, 'verify')).body.code).toBe(
    'PAYMENT_MISMATCH',
  );
  expect((await prisma.payment.findFirstOrThrow()).status).toBe('pending');
});
it('rejects malformed timestamp headers and does not expose review-required checkout URLs through initialization', async () => {
  env.PAYSTACK_WEBHOOK_SECRET = signingSecret;
  const time = Math.floor(Date.now() / 1000);
  for (const signature of [
    `t=${time},t=${time},v1=whk_test:${'0'.repeat(128)}`,
    `t=bad,v1=whk_test:${'0'.repeat(128)}`,
    `t=${time},v1=bad`,
  ]) {
    expect(
      (await signed({ event: 'other', data: {} }, { modern: true, signature }))
        .status,
    ).toBe(401);
  }
  const f = await initialized();
  mockVerify(f.payment.reference, { status: 'reversed', paid_at: null });
  expect((await send(f.auth, f.order.id, 'verify')).body.data.status).toBe(
    'review_required',
  );
  expect((await send(f.auth, f.order.id)).body.code).toBe(
    'PAYMENT_REVIEW_REQUIRED',
  );
});
it('enforces amount, mode and currency constraints in MariaDB', async () => {
  const f = await initialized();
  const where = { orderId: f.order.id };
  await expect(
    prisma.payment.update({ where, data: { amount: 0n } }),
  ).rejects.toThrow();
  await expect(
    prisma.payment.update({
      where,
      data: { amount: BigInt(Number.MAX_SAFE_INTEGER) + 1n },
    }),
  ).rejects.toThrow();
  await expect(
    prisma.payment.update({ where, data: { currency: 'USD' } }),
  ).rejects.toThrow();
  await expect(
    prisma.payment.update({ where, data: { mode: 'oops' } }),
  ).rejects.toThrow();
});

// M8 lifecycle tests use the same guarded real MariaDB and mocked provider boundary.
async function expiringFixture(withPayment = true) {
  const f = withPayment ? await initialized() : await fixture();
  const product = await prisma.product.create({
    data: {
      name: 'Reserved item',
      description: '',
      price: 12345n,
      originalPrice: 12345n,
      stock: 7,
      category: { create: { name: 'Expiry category', image: '' } },
    },
  });
  await prisma.orderItem.create({
    data: {
      orderId: f.order.id,
      position: 0,
      productId: product.id,
      variantId: 'default',
      name: product.name,
      quantity: 2,
      unitPrice: 12345n,
      total: 24690n,
    },
  });
  await prisma.order.update({
    where: { id: f.order.id },
    data: { paymentExpiresAt: new Date(Date.now() - 1000) },
  });
  return {
    ...f,
    product,
    storedPayment: await prisma.payment.findUnique({
      where: { orderId: f.order.id },
    }),
  };
}
it('expires an uninitialized order once under concurrent workers and increments the catalogue version', async () => {
  const f = await expiringFixture(false);
  await Promise.all([reconcileOrder(f.order.id), reconcileOrder(f.order.id)]);
  const product = await prisma.product.findUniqueOrThrow({
    where: { id: f.product.id },
  });
  expect(product.stock).toBe(9);
  expect(product.version).toBe(f.product.version + 1);
  const order = await prisma.order.findUniqueOrThrow({
    where: { id: f.order.id },
  });
  expect(order.status).toBe('cancelled');
  expect(order.stockReleasedAt).not.toBeNull();
  expect((await send(f.auth, f.order.id)).body.code).toBe('ORDER_NOT_PAYABLE');
});
it('blocks expired payment initialization before the worker runs', async () => {
  const f = await expiringFixture(false);
  expect((await send(f.auth, f.order.id)).body.code).toBe(
    'ORDER_PAYMENT_EXPIRED',
  );
  expect(await prisma.payment.count()).toBe(0);
  expect(fetchMock).not.toHaveBeenCalled();
});
it.each(['failed', 'abandoned'])(
  'releases stock only after fresh provider confirmation of %s',
  async (status) => {
    const f = await expiringFixture();
    mockVerify(f.storedPayment!.reference, { status, paid_at: null });
    await reconcileOrder(f.order.id);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: f.product.id } }))
        .stock,
    ).toBe(9);
    expect(
      (await send(f.auth, f.order.id, 'read')).body.data.authorizationUrl,
    ).toBeNull();
  },
);
it.each(['pending', 'ongoing', 'processing', 'queued', 'reversed'])(
  'retains stock for uncertain provider status %s',
  async (status) => {
    const f = await expiringFixture();
    mockVerify(f.storedPayment!.reference, { status, paid_at: null });
    await reconcileOrder(f.order.id);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: f.product.id } }))
        .stock,
    ).toBe(7);
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: f.order.id } }))
        .status,
    ).toBe('pending');
  },
);
it('reconciles successful payment before release even after the deadline', async () => {
  const f = await expiringFixture();
  mockVerify(f.storedPayment!.reference);
  await reconcileOrder(f.order.id);
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: f.order.id } }))
      .paymentStatus,
  ).toBe('paid');
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: f.product.id } }))
      .stock,
  ).toBe(7);
});
it('records late payment for review without resurrecting stock or order, and ignores a later stale failure', async () => {
  const f = await expiringFixture();
  mockVerify(f.storedPayment!.reference, { status: 'failed', paid_at: null });
  await reconcileOrder(f.order.id);
  mockVerify(f.storedPayment!.reference);
  const late = await send(f.auth, f.order.id, 'verify');
  expect(late.body.data.status).toBe('review_required');
  expect(late.body.data.paidAt).not.toBeNull();
  mockVerify(f.storedPayment!.reference, { status: 'failed', paid_at: null });
  expect((await send(f.auth, f.order.id, 'verify')).body.data.status).toBe(
    'review_required',
  );
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: f.product.id } }))
      .stock,
  ).toBe(9);
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: f.order.id } }))
      .status,
  ).toBe('cancelled');
});
it('retains stock on provider errors or mismatched money and continues the next batch item', async () => {
  const f = await expiringFixture();
  const g = await expiringFixture(false);
  const result = await processOrderBatch();
  expect(result.failed).toBe(1);
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: f.product.id } }))
      .stock,
  ).toBe(7);
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: g.product.id } }))
      .stock,
  ).toBe(9);
  mockVerify(f.storedPayment!.reference, {
    amount: 1,
    status: 'failed',
    paid_at: null,
  });
  await expect(reconcileOrder(f.order.id)).rejects.toThrow();
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: f.product.id } }))
      .stock,
  ).toBe(7);
});
it('leaves legacy orders, future deadlines and active initialization leases untouched', async () => {
  const legacy = await fixture();
  await reconcileOrder(legacy.order.id);
  const f = await expiringFixture(false);
  await prisma.order.update({
    where: { id: f.order.id },
    data: { paymentExpiresAt: new Date(Date.now() + 60000) },
  });
  await reconcileOrder(f.order.id);
  const g = await expiringFixture();
  await prisma.payment.update({
    where: { orderId: g.order.id },
    data: { initLeaseUntil: new Date(Date.now() + 60000) },
  });
  await reconcileOrder(g.order.id);
  expect(await prisma.order.count({ where: { status: 'cancelled' } })).toBe(0);
});
it('rolls back release when a historical product is missing', async () => {
  const f = await expiringFixture(false);
  await prisma.product.delete({ where: { id: f.product.id } });
  await expect(reconcileOrder(f.order.id)).rejects.toThrow(
    'Inventory needs manual review',
  );
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: f.order.id } }))
      .stockReleasedAt,
  ).toBeNull();
});
it('keeps paid stock allocated when a worker verification loses a race to settlement', async () => {
  const f = await expiringFixture();
  let release!: () => void;
  let started!: () => void;
  const waiting = new Promise<void>((r) => {
    started = r;
  });
  const gate = new Promise<void>((r) => {
    release = r;
  });
  fetchMock.mockImplementationOnce(async () => {
    started();
    await gate;
    return response({
      status: true,
      data: verified(f.storedPayment!.reference, {
        status: 'failed',
        paid_at: null,
      }),
    });
  });
  const worker = reconcileOrder(f.order.id);
  await waiting;
  try {
    mockVerify(f.storedPayment!.reference);
    expect((await send(f.auth, f.order.id, 'verify')).body.data.status).toBe(
      'succeeded',
    );
  } finally {
    release();
  }
  await worker;
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: f.product.id } }))
      .stock,
  ).toBe(7);
});
it('acknowledges duplicate signed late-success webhooks while retaining a single review record', async () => {
  const f = await expiringFixture();
  mockVerify(f.storedPayment!.reference, {
    status: 'abandoned',
    paid_at: null,
  });
  await reconcileOrder(f.order.id);
  const event = {
    event: 'charge.success',
    data: verified(f.storedPayment!.reference),
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    mockVerify(f.storedPayment!.reference);
    expect((await signed(event)).status).toBe(200);
  }
  expect(
    await prisma.payment.count({ where: { status: 'review_required' } }),
  ).toBe(1);
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: f.product.id } }))
      .stock,
  ).toBe(9);
});
it('rolls back all restored products if a later historical product is missing', async () => {
  const f = await expiringFixture(false);
  await prisma.orderItem.create({
    data: {
      orderId: f.order.id,
      position: 1,
      productId: 'ffffffff-ffff-4fff-bfff-ffffffffffff',
      variantId: 'default',
      name: 'Removed item',
      quantity: 1,
      unitPrice: 1n,
      total: 1n,
    },
  });
  await expect(reconcileOrder(f.order.id)).rejects.toThrow();
  const product = await prisma.product.findUniqueOrThrow({
    where: { id: f.product.id },
  });
  expect(product.stock).toBe(7);
  expect(product.version).toBe(f.product.version);
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: f.order.id } }))
      .stockReleasedAt,
  ).toBeNull();
});
it('does not reprocess completed attempts before the retry interval or keep scanning cancelled orders without payments', async () => {
  const f = await expiringFixture(false);
  expect(await processOrderBatch()).toEqual({ processed: 1, failed: 0 });
  expect(await processOrderBatch()).toEqual({ processed: 0, failed: 0 });
  const g = await expiringFixture();
  mockVerify(g.storedPayment!.reference, { status: 'pending', paid_at: null });
  expect(await processOrderBatch()).toEqual({ processed: 1, failed: 0 });
  expect(await processOrderBatch()).toEqual({ processed: 0, failed: 0 });
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: f.order.id } }))
      .status,
  ).toBe('cancelled');
});
it('clears expired initialization claims so delayed initialization cannot restore a cancelled checkout URL', async () => {
  const f = await expiringFixture();
  const token = randomUUID();
  await prisma.payment.update({
    where: { orderId: f.order.id },
    data: { initToken: token, initLeaseUntil: new Date(0) },
  });
  mockVerify(f.storedPayment!.reference, { status: 'failed', paid_at: null });
  await reconcileOrder(f.order.id);
  await repository.completeInitialization(
    f.storedPayment!.id,
    token,
    'https://checkout.paystack.com/fixture',
  );
  const payment = await prisma.payment.findUniqueOrThrow({
    where: { orderId: f.order.id },
  });
  expect(payment.authorizationUrl).toBeNull();
  expect(payment.initToken).toBeNull();
});
