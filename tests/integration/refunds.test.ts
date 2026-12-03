import { randomUUID } from 'node:crypto';
import {
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  expect,
  it,
  vi,
} from 'vitest';
import request from 'supertest';
import type { Role } from '@prisma/client';
import { createApp } from '@/app.js';
import { prisma } from '@/lib/prisma.js';
import { env } from '@/config/env.js';
import { newSession } from '@/modules/auth/auth.session.js';
import { apply } from '@/modules/payments/payments.service.js';
import { transactionSchema } from '@/modules/payments/payments.schema.js';
import { detailSchema, listSchema } from '@/modules/refunds/refunds.schema.js';
import { processRefundBatch } from '@/modules/refunds/refunds.service.js';
import * as repo from '@/modules/refunds/refunds.repository.js';
import { migrateTestDatabase, resetTestDatabase } from './database.js';
const app = createApp({ rateLimit: 10000 });
const fetchMock = vi.fn<typeof fetch>();
let migrated = false;
beforeAll(() => {
  migrateTestDatabase();
  migrated = true;
});
beforeEach(async () => {
  await resetTestDatabase();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  fetchMock.mockRejectedValue(new Error('secret provider data'));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  try {
    if (migrated) await resetTestDatabase();
  } finally {
    await prisma.$disconnect();
  }
});
async function auth(role: Role = 'SUPER_ADMIN', mfa = true) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      fullName: 'Reviewer',
      passwordHash: 'unused',
      role,
    },
  });
  const session = newSession(user, mfa);
  await prisma.session.create({ data: session.data });
  return {
    id: user.id,
    cookie: `cadna_admin=${session.raw}`,
    csrf: session.data.csrfToken,
  };
}
type Auth = Awaited<ReturnType<typeof auth>>;
async function fixture() {
  const admin = await auth();
  const customer = await auth('CUSTOMER', false);
  const order = await prisma.order.create({
    data: {
      customerId: customer.id,
      reference: `CADNA-${randomUUID()}`,
      idempotencyKey: randomUUID(),
      requestHash: 'a'.repeat(64),
      fullName: 'Customer',
      email: 'customer@example.test',
      phone: '+2348012345678',
      address: '12 Market Road',
      city: 'Ikeja',
      state: 'Lagos',
      instructions: '',
      subtotal: 12345n,
      total: 12345n,
      status: 'cancelled',
      stockReleasedAt: new Date(),
      paymentExpiresAt: new Date(Date.now() - 60000),
    },
  });
  const payment = await prisma.payment.create({
    data: {
      orderId: order.id,
      reference: `CADNAPAY-${randomUUID()}`,
      amount: order.total,
      mode: 'test',
      status: 'review_required',
      paidAt: new Date(),
      transactionId: '123456',
    },
  });
  return { admin, customer, order, payment, key: randomUUID() };
}
const response = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
function send(
  a: Auth,
  id: string,
  action: 'read' | 'create' | 'verify' | 'list',
  key: string = randomUUID(),
  body: object = {},
) {
  const path = `/api/v1/admin/payments${action === 'list' ? '' : `/${id}`}${action === 'create' ? '/refund' : action === 'verify' ? '/refund/verify' : ''}`;
  const req =
    action === 'read' || action === 'list'
      ? request(app).get(path)
      : request(app).post(path);
  return req
    .set('Cookie', a.cookie)
    .set('X-CADNA-Client', 'web')
    .set('X-CSRF-Token', a.csrf)
    .set('Idempotency-Key', key)
    .send(body);
}
const reason = { reason: 'Late payment after order expiry' };
function providerData(
  reference: string,
  changes: Record<string, unknown> = {},
) {
  return {
    id: 4567,
    reference,
    transaction: 123456,
    amount: 12345,
    currency: 'NGN',
    domain: 'test',
    status: 'pending',
    ...changes,
  };
}
function mockCreate(changes: Record<string, unknown> = {}) {
  fetchMock.mockImplementationOnce(async (_url, options) => {
    const body = JSON.parse(options!.body as string);
    return response({
      status: true,
      data: providerData(body.reference, {
        transaction: { id: 123456 },
        ...changes,
      }),
    });
  });
}
async function created() {
  const f = await fixture();
  mockCreate();
  const result = await send(f.admin, f.payment.id, 'create', f.key, reason);
  expect(result.status).toBe(200);
  return {
    ...f,
    refund: await prisma.refund.findUniqueOrThrow({
      where: { paymentId: f.payment.id },
    }),
  };
}
it('lists reviews and returns sanitized details with audit and server-calculated refund amount', async () => {
  const f = await created();
  const queued = await send(f.admin, '', 'list');
  expect(listSchema.safeParse(queued.body.data).success).toBe(true);
  expect(queued.body.data.total).toBe(1);
  const read = await send(f.admin, f.payment.id, 'read');
  expect(detailSchema.safeParse(read.body.data).success).toBe(true);
  expect(read.headers['cache-control']).toBe('no-store');
  expect(read.body.data.audit).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        actorId: f.admin.id,
        action: 'refund_requested',
        note: reason.reason,
      }),
    ]),
  );
  expect(JSON.stringify(read.body)).not.toMatch(
    /passwordHash|idempotencyKey|leaseUntil/,
  );
  const payload = JSON.parse(fetchMock.mock.calls[0]![1]!.body as string);
  expect(payload).toMatchObject({
    transaction: f.payment.reference,
    amount: 12345,
    currency: 'NGN',
    reference: f.refund.reference,
  });
});
it('replays the same request without another provider call and rejects changed keys/reasons', async () => {
  const f = await created();
  expect(
    (await send(f.admin, f.payment.id, 'create', f.key, reason)).status,
  ).toBe(200);
  expect(
    (await send(f.admin, f.payment.id, 'create', randomUUID(), reason)).status,
  ).toBe(409);
  expect(
    (
      await send(f.admin, f.payment.id, 'create', f.key, {
        reason: 'Another reason',
      })
    ).status,
  ).toBe(409);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(await prisma.refund.count()).toBe(1);
});
it('serializes concurrent initiation and keeps one provider reference', async () => {
  const f = await fixture();
  let start!: () => void;
  let release!: () => void;
  const started = new Promise<void>((r) => {
    start = r;
  });
  const gate = new Promise<void>((r) => {
    release = r;
  });
  fetchMock.mockImplementationOnce(async (_url, options) => {
    start();
    await gate;
    return response({
      status: true,
      data: providerData(JSON.parse(options!.body as string).reference),
    });
  });
  const first = send(f.admin, f.payment.id, 'create', f.key, reason).then(
    (r) => r,
  );
  await started;
  try {
    expect(
      (await send(f.admin, f.payment.id, 'create', f.key, reason)).status,
    ).toBe(200);
  } finally {
    release();
  }
  expect((await first).status).toBe(200);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
it('recovers a lost create response by looking up the same reference without a second POST', async () => {
  const f = await fixture();
  fetchMock.mockRejectedValueOnce(new Error('timeout'));
  fetchMock.mockImplementationOnce(async (url) =>
    response({
      status: true,
      data: [providerData(new URL(String(url)).searchParams.get('reference')!)],
    }),
  );
  expect(
    (await send(f.admin, f.payment.id, 'create', f.key, reason)).status,
  ).toBe(200);
  expect(
    fetchMock.mock.calls.filter((c) => c[1]?.method === 'POST'),
  ).toHaveLength(1);
});
it('retains an unknown outcome and safely retries with the same reference', async () => {
  const f = await fixture();
  const first = await send(f.admin, f.payment.id, 'create', f.key, reason);
  expect(first.status).toBe(502);
  expect(first.body.code).toBe('REFUND_UNCERTAIN');
  expect(JSON.stringify(first.body)).not.toContain('secret');
  const saved = await prisma.refund.findFirstOrThrow();
  expect(saved.status).toBe('unknown');
  fetchMock.mockResolvedValueOnce(response({ status: true, data: [] }));
  mockCreate();
  expect(
    (await send(f.admin, f.payment.id, 'create', f.key, reason)).status,
  ).toBe(200);
  expect((await prisma.refund.findFirstOrThrow()).reference).toBe(
    saved.reference,
  );
  expect(
    await prisma.paymentAudit.count({ where: { action: 'refund_requested' } }),
  ).toBe(1);
});
it.each(['pending', 'processing', 'needs-attention', 'failed', 'processed'])(
  'records verified provider status %s',
  async (status) => {
    const f = await created();
    fetchMock.mockResolvedValueOnce(
      response({
        status: true,
        data: [providerData(f.refund.reference, { status })],
      }),
    );
    const result = await send(f.admin, f.payment.id, 'verify');
    expect(result.status).toBe(200);
    expect(result.body.data.refund.status).toBe(status.replace('-', '_'));
    expect(result.body.data.status).toBe(
      status === 'processed' ? 'refunded' : 'review_required',
    );
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: f.order.id },
    });
    expect(order.status).toBe('cancelled');
    expect(order.stockReleasedAt).toEqual(f.order.stockReleasedAt);
  },
);
it.each([
  { amount: 1 },
  { domain: 'live' },
  { transaction: 987 },
  { reference: 'wrong-reference' },
  { id: 999 },
])('rejects mismatched refund verification %#', async (change) => {
  const f = await created();
  fetchMock.mockResolvedValueOnce(
    response({
      status: true,
      data: [
        providerData(f.refund.reference, { status: 'processed', ...change }),
      ],
    }),
  );
  expect((await send(f.admin, f.payment.id, 'verify')).status).toBe(409);
  expect(
    (await prisma.payment.findUniqueOrThrow({ where: { id: f.payment.id } }))
      .status,
  ).toBe('review_required');
});
it.each([
  { currency: 'USD' },
  { amount: -1 },
  { id: Number.MAX_SAFE_INTEGER + 1 },
  { status: 'invented' },
])('rejects malformed provider refund %#', async (change) => {
  const f = await created();
  fetchMock.mockResolvedValueOnce(
    response({
      status: true,
      data: [providerData(f.refund.reference, change)],
    }),
  );
  expect((await send(f.admin, f.payment.id, 'verify')).status).toBe(502);
});
it('keeps processed refunds monotonic across stale reads and duplicate payment success', async () => {
  const f = await created();
  let start!: () => void;
  let release!: () => void;
  const started = new Promise<void>((r) => {
    start = r;
  });
  const gate = new Promise<void>((r) => {
    release = r;
  });
  fetchMock.mockImplementationOnce(async () => {
    start();
    await gate;
    return response({
      status: true,
      data: [providerData(f.refund.reference, { status: 'failed' })],
    });
  });
  const stale = send(f.admin, f.payment.id, 'verify').then((r) => r);
  await started;
  try {
    fetchMock.mockResolvedValueOnce(
      response({
        status: true,
        data: [providerData(f.refund.reference, { status: 'processed' })],
      }),
    );
    expect((await send(f.admin, f.payment.id, 'verify')).body.data.status).toBe(
      'refunded',
    );
  } finally {
    release();
  }
  expect((await stale).body.data.refund.status).toBe('processed');
  await apply(
    f.payment,
    transactionSchema.parse({
      id: 123456,
      reference: f.payment.reference,
      amount: 12345,
      currency: 'NGN',
      domain: 'test',
      status: 'success',
      paid_at: new Date().toISOString(),
    }),
  );
  expect(
    (await prisma.payment.findUniqueOrThrow({ where: { id: f.payment.id } }))
      .status,
  ).toBe('refunded');
});
it('rejects ineligible orders and payments without provider calls', async () => {
  const f = await fixture();
  await prisma.order.update({
    where: { id: f.order.id },
    data: { status: 'processing' },
  });
  expect(
    (await send(f.admin, f.payment.id, 'create', f.key, reason)).body.code,
  ).toBe('REFUND_NOT_ELIGIBLE');
  await prisma.order.update({
    where: { id: f.order.id },
    data: { status: 'cancelled' },
  });
  await prisma.payment.update({
    where: { id: f.payment.id },
    data: { paidAt: null },
  });
  expect(
    (await send(f.admin, f.payment.id, 'create', f.key, reason)).status,
  ).toBe(409);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await prisma.refund.count()).toBe(0);
});
it('rejects mismatched provider mode and disabled configuration', async () => {
  const f = await fixture();
  await prisma.payment.update({
    where: { id: f.payment.id },
    data: { mode: 'live' },
  });
  expect(
    (await send(f.admin, f.payment.id, 'create', f.key, reason)).body.code,
  ).toBe('PAYMENT_MODE_MISMATCH');
  const key = env.PAYSTACK_SECRET_KEY;
  try {
    env.PAYSTACK_SECRET_KEY = undefined;
    expect(
      (await send(f.admin, f.payment.id, 'create', f.key, reason)).status,
    ).toBe(503);
  } finally {
    env.PAYSTACK_SECRET_KEY = key;
  }
});
it('handles absent refunds, unknown provider references and missing payments', async () => {
  const f = await fixture();
  expect((await send(f.admin, f.payment.id, 'verify')).status).toBe(404);
  mockCreate();
  await send(f.admin, f.payment.id, 'create', f.key, reason);
  fetchMock.mockResolvedValueOnce(response({ status: true, data: [] }));
  expect((await send(f.admin, f.payment.id, 'verify')).body.code).toBe(
    'REFUND_NOT_CONFIRMED',
  );
  for (const action of ['read', 'create', 'verify'] as const)
    expect(
      (
        await send(
          f.admin,
          randomUUID(),
          action,
          f.key,
          action === 'create' ? reason : {},
        )
      ).status,
    ).toBe(404);
});
it.each(['list', 'read', 'create', 'verify'] as const)(
  'enforces authentication, MFA, roles and malformed inputs for %s',
  async (action) => {
    const f = await fixture();
    const body = action === 'create' ? reason : {};
    const path = `/api/v1/admin/payments${action === 'list' ? '' : `/${f.payment.id}`}${action === 'create' ? '/refund' : action === 'verify' ? '/refund/verify' : ''}`;
    const unauth =
      action === 'list' || action === 'read'
        ? request(app).get(path)
        : request(app).post(path);
    expect((await unauth.set('X-CADNA-Client', 'web').send(body)).status).toBe(
      401,
    );
    expect(
      (await send(f.customer, f.payment.id, action, f.key, body)).status,
    ).toBe(403);
    const noMfa = await auth('SUPER_ADMIN', false);
    expect((await send(noMfa, f.payment.id, action, f.key, body)).status).toBe(
      403,
    );
    const care = await auth('CUSTOMER_CARE');
    expect((await send(care, f.payment.id, action, f.key, body)).status).toBe(
      action === 'read' || action === 'list' ? 200 : 403,
    );
    expect(
      (await send(f.admin, f.payment.id, action, f.key, { ...body, amount: 1 }))
        .status,
    ).toBe(400);
    expect(
      (
        await send(f.admin, f.payment.id, action, f.key, body).query({
          extra: 1,
        })
      ).status,
    ).toBe(400);
    if (action !== 'list')
      expect((await send(f.admin, 'bad', action, f.key, body)).status).toBe(
        400,
      );
  },
);
it.each(['create', 'verify'] as const)(
  'requires client and CSRF headers for %s',
  async (action) => {
    const f = await fixture();
    const path = `/api/v1/admin/payments/${f.payment.id}/refund${action === 'verify' ? '/verify' : ''}`;
    expect(
      (await request(app).post(path).set('Cookie', f.admin.cookie).send({}))
        .status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(path)
          .set('Cookie', f.admin.cookie)
          .set('X-CADNA-Client', 'web')
          .send({})
      ).status,
    ).toBe(403);
  },
);
it('validates refund reason and idempotency header and permits operations lead', async () => {
  const f = await fixture();
  expect(
    (await send(f.admin, f.payment.id, 'create', 'bad', reason)).status,
  ).toBe(400);
  expect(
    (await send(f.admin, f.payment.id, 'create', f.key, { reason: 'x' }))
      .status,
  ).toBe(400);
  const lead = await auth('OPERATIONS_LEAD');
  mockCreate();
  expect((await send(lead, f.payment.id, 'create', f.key, reason)).status).toBe(
    200,
  );
});
it.each(['read', 'create', 'verify'] as const)(
  'sanitizes database failure for %s',
  async (action) => {
    const f = await fixture();
    vi.spyOn(repo, 'find').mockRejectedValueOnce(
      new Error('secret credentials'),
    );
    const result = await send(
      f.admin,
      f.payment.id,
      action,
      f.key,
      action === 'create' ? reason : {},
    );
    expect(result.status).toBe(500);
    expect(JSON.stringify(result.body)).not.toContain('secret');
  },
);
it('sanitizes queue failure and validates pagination/status', async () => {
  const f = await fixture();
  expect((await send(f.admin, '', 'list').query({ page: -1 })).status).toBe(
    400,
  );
  expect(
    (await send(f.admin, '', 'list').query({ status: 'bad' })).status,
  ).toBe(400);
  vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(new Error('secret'));
  const result = await send(f.admin, '', 'list');
  expect(result.status).toBe(500);
  expect(JSON.stringify(result.body)).not.toContain('secret');
});
it('polls refunds in the worker without creating funds movements and respects retry cadence', async () => {
  const f = await created();
  await prisma.refund.update({
    where: { id: f.refund.id },
    data: { checkedAt: null },
  });
  fetchMock.mockResolvedValueOnce(
    response({
      status: true,
      data: [providerData(f.refund.reference, { status: 'processed' })],
    }),
  );
  expect(await processRefundBatch()).toEqual({ processed: 1, failed: 0 });
  expect(await processRefundBatch()).toEqual({ processed: 0, failed: 0 });
  expect(
    fetchMock.mock.calls.filter((c) => c[1]?.method === 'POST'),
  ).toHaveLength(1);
});
it('publishes secured zod-derived admin contracts', async () => {
  const result = await request(createApp({ mode: 'development' })).get(
    '/api/docs/openapi.json',
  );
  for (const [suffix, method] of [
    ['', 'get'],
    ['/{id}', 'get'],
    ['/{id}/refund', 'post'],
    ['/{id}/refund/verify', 'post'],
  ]) {
    expect(
      result.body.paths[`/api/v1/admin/payments${suffix}`][method!].security,
    ).toEqual([{ adminSession: [] }]);
  }
});
it('rolls back the refund claim when its audit record cannot be written', async () => {
  const f = await fixture();
  const original = repo.transaction;
  vi.spyOn(repo, 'transaction').mockImplementationOnce((work) =>
    original(async (tx) => {
      vi.spyOn(tx.paymentAudit, 'create').mockImplementationOnce(() => {
        throw new Error('private database failure');
      });
      return work(tx);
    }),
  );
  expect(
    (await send(f.admin, f.payment.id, 'create', f.key, reason)).status,
  ).toBe(500);
  expect(await prisma.refund.count()).toBe(0);
  expect(await prisma.paymentAudit.count()).toBe(0);
  expect(fetchMock).not.toHaveBeenCalled();
});
it('atomically rolls back processed status if payment completion fails', async () => {
  const f = await created();
  fetchMock.mockResolvedValueOnce(
    response({
      status: true,
      data: [providerData(f.refund.reference, { status: 'processed' })],
    }),
  );
  const original = repo.transaction;
  vi.spyOn(repo, 'transaction').mockImplementationOnce((work) =>
    original(async (tx) => {
      vi.spyOn(tx.payment, 'update').mockImplementationOnce(() => {
        throw new Error('private database failure');
      });
      return work(tx);
    }),
  );
  expect((await send(f.admin, f.payment.id, 'verify')).status).toBe(500);
  expect((await prisma.refund.findFirstOrThrow()).status).toBe('pending');
  expect(
    await prisma.paymentAudit.count({ where: { note: 'processed' } }),
  ).toBe(0);
});
it('counts worker provider failures without losing retry eligibility permanently', async () => {
  const f = await created();
  await prisma.refund.update({
    where: { id: f.refund.id },
    data: { checkedAt: null },
  });
  expect(await processRefundBatch()).toEqual({ processed: 1, failed: 1 });
  expect(await processRefundBatch()).toEqual({ processed: 0, failed: 0 });
  expect((await prisma.refund.findFirstOrThrow()).status).toBe('pending');
});
