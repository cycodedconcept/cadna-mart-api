import { randomUUID } from 'node:crypto';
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
import type { Role, OrderStatus } from '@prisma/client';
import { prisma } from '@/lib/prisma.js';
import { createApp } from '@/app.js';
import { newSession } from '@/modules/auth/auth.session.js';
import { seedSellers, onboardedSellers } from '@/modules/delivery/sellers.js';
import * as repo from '@/modules/seller-orders/seller-orders.repository.js';
import * as schemas from '@/modules/seller-orders/seller-orders.schema.js';
import { migrateTestDatabase, resetTestDatabase } from './database.js';
const app = createApp({ rateLimit: 10000 });
const first = onboardedSellers[0].id,
  second = onboardedSellers[1].id;
let migrated = false;
beforeAll(() => {
  migrateTestDatabase();
  migrated = true;
});
beforeEach(async () => {
  await resetTestDatabase();
  await seedSellers(prisma);
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  try {
    if (migrated) await resetTestDatabase();
  } finally {
    await prisma.$disconnect();
  }
});
async function login(sellerId: string = first, role: Role = 'SELLER') {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      fullName: 'Manager',
      passwordHash: 'unused',
      role,
      ...(role === 'SELLER' ? { sellerId } : {}),
    },
  });
  const session = newSession(user, false);
  await prisma.session.create({ data: session.data });
  return { user, cookie: `cadna_seller=${session.raw}` };
}
async function fixture(status: OrderStatus = 'processing', paid = true) {
  const buyer = await login(first, 'CUSTOMER');
  const order = await prisma.order.create({
    data: {
      customerId: buyer.user.id,
      reference: `CADNA-${randomUUID()}`,
      idempotencyKey: randomUUID(),
      requestHash: 'a'.repeat(64),
      fullName: 'Private Buyer',
      email: 'private-buyer@example.test',
      phone: '+2348099999999',
      address: 'Private buyer address',
      city: 'Ikeja',
      state: 'Lagos',
      instructions: 'Call +2348099999999 or private-buyer@example.test',
      subtotal: 3000n,
      total: 3000n,
      status,
      paymentStatus: paid ? 'paid' : 'unpaid',
      paidAt: paid ? new Date('2026-12-03T10:00:00Z') : null,
      items: {
        create: [
          {
            position: 0,
            productId: randomUUID(),
            variantId: 'default',
            name: 'Own item',
            quantity: 1,
            unitPrice: 1000n,
            total: 1000n,
            sellerId: first,
            sellerAmount: 900n,
            commission: 100n,
          },
          {
            position: 1,
            productId: randomUUID(),
            variantId: 'default',
            name: 'Other seller private item',
            quantity: 1,
            unitPrice: 2000n,
            total: 2000n,
            sellerId: second,
            sellerAmount: 1800n,
            commission: 200n,
          },
        ],
      },
      shipments: {
        create: [
          {
            sellerId: first,
            snapshot: {
              pickupAddress: 'Seller warehouse',
              pickupAt: '2026-12-04T12:00:00Z',
              email: 'private-buyer@example.test',
              phone: '+2348099999999',
              destination: 'Private buyer address',
            },
          },
          {
            sellerId: second,
            snapshot: {
              pickupAddress: 'Other seller warehouse',
              pickupAt: '2026-12-04T12:00:00Z',
            },
          },
        ],
      },
      payment: {
        create: {
          reference: `CADNAPAY-${randomUUID()}`,
          amount: 3000n,
          mode: 'test',
          status: paid ? 'succeeded' : 'pending',
        },
      },
    },
  });
  return order;
}
function get(cookie: string, path: string) {
  return request(app)
    .get('/api/v1/seller/' + path)
    .set('Cookie', cookie);
}
function privateFree(value: unknown) {
  const raw = JSON.stringify(value);
  expect(raw).not.toMatch(
    /private-buyer|2348099999999|Other seller private item|Other seller warehouse/,
  );
  function walk(v: unknown) {
    if (v && typeof v === 'object') {
      for (const [key, child] of Object.entries(v)) {
        expect([
          'email',
          'phone',
          'customerId',
          'instructions',
          'destination',
          'snapshot',
        ]).not.toContain(key);
        walk(child);
      }
    }
  }
  walk(value);
}
it('projects only own items/shipments and never serializes buyer contact or nested snapshot extras', async () => {
  const a = await login();
  const order = await fixture();
  for (const path of ['orders', `orders/${order.id}`]) {
    const result = await get(a.cookie, path);
    expect(result.status).toBe(200);
    expect(result.headers['cache-control']).toBe('no-store');
    privateFree(result.body);
    const data =
      path === 'orders' ? result.body.data.orders[0] : result.body.data;
    expect(schemas.orderSchema.safeParse(data).success).toBe(true);
    expect(data.customer).toEqual({
      fullName: 'Private Buyer',
      address: 'Private buyer address',
      city: 'Ikeja',
      state: 'Lagos',
    });
    expect(data.items).toHaveLength(1);
    expect(data.shipments).toHaveLength(1);
    expect(data.totals).toEqual({
      itemTotal: 1000,
      commission: 100,
      sellerAmount: 900,
    });
  }
});
it('enforces historical ownership even when catalogue records no longer exist', async () => {
  const a = await login();
  const b = await login(second);
  const order = await fixture();
  await prisma.orderItem.deleteMany({
    where: { orderId: order.id, sellerId: second },
  });
  expect((await get(a.cookie, `orders/${order.id}`)).status).toBe(200);
  expect((await get(b.cookie, `orders/${order.id}`)).status).toBe(404);
  expect((await get(b.cookie, 'orders')).body.data.total).toBe(0);
  expect((await get(a.cookie, `orders/${randomUUID()}`)).status).toBe(404);
});
it('computes own earnings from immutable snapshots excluding unpaid, cancelled and refunded payments', async () => {
  const a = await login();
  await fixture();
  await fixture('shipped');
  await fixture('delivered');
  await fixture('pending', false);
  await fixture('cancelled', true);
  const refunded = await fixture();
  await prisma.payment.update({
    where: { orderId: refunded.id },
    data: { status: 'refunded' },
  });
  const result = await get(a.cookie, 'earnings');
  expect(result.status).toBe(200);
  expect(schemas.earningsSchema.safeParse(result.body.data).success).toBe(true);
  expect(result.body.data).toMatchObject({
    orderCount: 3,
    itemTotal: 3000,
    commission: 300,
    sellerAmount: 2700,
  });
  privateFree(result.body);
  expect(
    (await get(a.cookie, `orders/${refunded.id}`)).body.data.earningsEligible,
  ).toBe(false);
});
it('filters statements by paidAt inclusive start/exclusive end and returns zeros for empty periods', async () => {
  const a = await login();
  await fixture();
  expect(
    (
      await get(a.cookie, 'earnings').query({
        from: '2026-12-03T10:00:00Z',
        to: '2026-12-03T11:00:00Z',
      })
    ).body.data.orderCount,
  ).toBe(1);
  expect(
    (await get(a.cookie, 'earnings').query({ to: '2026-12-03T10:00:00Z' })).body
      .data.sellerAmount,
  ).toBe(0);
});
it('filters status and clamps pages without leaking other sellers orders', async () => {
  const a = await login();
  await fixture('pending', false);
  await fixture('delivered');
  const result = await get(a.cookie, 'orders').query({
    status: 'delivered',
    page: 999,
  });
  expect(result.status).toBe(200);
  expect(result.body.data.total).toBe(1);
  expect(result.body.data.page).toBe(1);
  expect(schemas.listSchema.safeParse(result.body.data).success).toBe(true);
});
it.each(['orders', 'orders/00000000-0000-4000-8000-000000000000', 'earnings'])(
  'rejects unauthenticated, wrong-role and suspended seller access: %s',
  async (path) => {
    expect((await request(app).get('/api/v1/seller/' + path)).status).toBe(401);
    const wrong = await login(first, 'SUPER_ADMIN');
    expect((await get(wrong.cookie, path)).status).toBe(403);
    const seller = await login();
    await prisma.seller.update({
      where: { id: first },
      data: { active: false },
    });
    expect((await get(seller.cookie, path)).status).toBe(403);
  },
);
it.each(['orders', 'earnings'])(
  'rejects unknown query/body fields for %s',
  async (path) => {
    const a = await login();
    expect((await get(a.cookie, path).query({ sellerId: second })).status).toBe(
      400,
    );
    expect((await get(a.cookie, path).send({ email: 'x' })).status).toBe(400);
  },
);
it('validates IDs, page/status and timestamp ranges', async () => {
  const a = await login();
  expect((await get(a.cookie, 'orders/bad')).status).toBe(400);
  for (const query of [{ page: 0 }, { page: 'bad' }, { status: 'bad' }])
    expect((await get(a.cookie, 'orders').query(query)).status).toBe(400);
  for (const query of [
    { from: 'bad' },
    { from: '2026-12-04T00:00:00Z', to: '2026-12-03T00:00:00Z' },
  ])
    expect((await get(a.cookie, 'earnings').query(query)).status).toBe(400);
  const order = await fixture();
  expect(
    (await get(a.cookie, `orders/${order.id}`).query({ extra: 1 })).status,
  ).toBe(400);
  expect(
    (await get(a.cookie, `orders/${order.id}`).send({ extra: 1 })).status,
  ).toBe(400);
});
it.each(['list', 'find', 'earnings'] as const)(
  'sanitizes repository failure for %s',
  async (method) => {
    const a = await login();
    vi.spyOn(repo, method).mockRejectedValueOnce(
      new Error('private-buyer@example.test secret'),
    );
    const path =
      method === 'list'
        ? 'orders'
        : method === 'find'
          ? `orders/${randomUUID()}`
          : 'earnings';
    const result = await get(a.cookie, path);
    expect(result.status).toBe(500);
    privateFree(result.body);
    expect(JSON.stringify(result.body)).not.toContain('secret');
  },
);
it('refuses imprecise aggregate money instead of rounding it', async () => {
  const a = await login();
  vi.spyOn(repo, 'earnings').mockResolvedValueOnce({
    orderCount: 2,
    totals: {
      total: 9007199254740992n,
      commission: 0n,
      sellerAmount: 9007199254740992n,
    },
  });
  const result = await get(a.cookie, 'earnings');
  expect(result.status).toBe(409);
  expect(result.body.code).toBe('STATEMENT_TOTAL_TOO_LARGE');
});
it('documents seller security and contact-free schemas', async () => {
  const result = await request(createApp({ mode: 'development' })).get(
    '/api/docs/openapi.json',
  );
  for (const path of [
    '/api/v1/seller/orders',
    '/api/v1/seller/orders/{id}',
    '/api/v1/seller/earnings',
  ]) {
    const op = result.body.paths[path].get;
    expect(op.security).toEqual([{ sellerSession: [] }]);
    privateFree(op.responses['200']);
  }
});
