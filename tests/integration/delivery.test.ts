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
import type { Role } from '@prisma/client';
import { prisma } from '@/lib/prisma.js';
import { createApp } from '@/app.js';
import { newSession } from '@/modules/auth/auth.session.js';
import { onboardedSellers, seedSellers } from '@/modules/delivery/sellers.js';
import * as service from '@/modules/delivery/delivery.service.js';
import * as repository from '@/modules/delivery/delivery.repository.js';
import { migrateTestDatabase, resetTestDatabase } from './database.js';
import { deliverySetup, fixtureRules } from './delivery-fixtures.js';
const app = createApp({ rateLimit: 10000 });
let migrated = false;
beforeAll(() => {
  migrateTestDatabase();
  migrated = true;
});
beforeEach(async () => {
  await resetTestDatabase();
  await deliverySetup();
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  try {
    if (migrated) await resetTestDatabase();
  } finally {
    await prisma.$disconnect();
  }
});
async function login(role: Role = 'CUSTOMER', mfa = true) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      fullName: 'Test User',
      passwordHash: 'fixture',
      role,
    },
  });
  const session = newSession(user, role !== 'CUSTOMER');
  session.data.mfaVerified = role !== 'CUSTOMER' && mfa;
  await prisma.session.create({ data: session.data });
  return {
    id: user.id,
    cookie: `cadna_${role === 'CUSTOMER' ? 'customer' : 'admin'}=${session.raw}`,
    csrf: session.data.csrfToken,
  };
}
type Login = Awaited<ReturnType<typeof login>>;
function send(
  auth: Login | null,
  method: 'get' | 'post' | 'put' | 'patch',
  path: string,
  body?: object,
) {
  const req = request(app)[method]('/api/v1' + path);
  if (auth) req.set('Cookie', auth.cookie).set('X-CSRF-Token', auth.csrf);
  if (method !== 'get') req.set('X-CADNA-Client', 'web');
  if (body !== undefined) req.send(body);
  return req;
}
const destination = {
  address: '12 Market Road',
  city: 'Ikeja',
  state: 'Lagos',
};
const customer = {
  ...destination,
  fullName: 'Ada Okafor',
  email: 'ada@example.test',
  phone: '+2348012345678',
};
function pickupAt() {
  const date = new Date(Date.now() + 7 * 86400000);
  date.setUTCHours(12, 0, 0, 0);
  while ([0, 6].includes(date.getUTCDay()))
    date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString();
}
async function product(sellerId: string = onboardedSellers[0].id) {
  return prisma.product.create({
    data: {
      name: 'Product',
      price: 10000n,
      originalPrice: 10000n,
      description: '',
      stock: 10,
      published: true,
      seller: { connect: { id: sellerId } },
      category: { create: { name: 'Category', image: '' } },
    },
  });
}
async function prepared(two = false) {
  const auth = await login();
  const ops = await login('OPERATIONS_LEAD');
  const a = await product();
  const items = [{ productId: a.id, quantity: 2 }];
  if (two)
    items.push({
      productId: (await product(onboardedSellers[1].id)).id,
      quantity: 1,
    });
  const requested = await send(auth, 'post', '/delivery/requests', {
    destination,
    items,
  });
  expect(requested.status).toBe(201);
  const id = requested.body.data.id as string;
  const routes = onboardedSellers.slice(0, two ? 2 : 1).map((s) => ({
    sellerId: s.id,
    distanceMeters: 10000,
    durationSeconds: 1200,
    pickupAt: pickupAt(),
  }));
  const quoted = await send(
    ops,
    'post',
    `/admin/delivery/requests/${id}/quote`,
    { routes },
  );
  expect(quoted.status).toBe(200);
  const orderBody = {
    customer,
    items,
    deliveryQuoteId: id,
    deliveryQuoteVersion: quoted.body.data.version as number,
  };
  return { auth, ops, id, items, routes, quoted, orderBody };
}
const checkout = (
  f: Awaited<ReturnType<typeof prepared>>,
  key = randomUUID(),
) => send(f.auth, 'post', '/orders', f.orderBody).set('Idempotency-Key', key);
it('seeds exactly the two sellers, preserves edits on reseeding, and uses CSI Lagos only', async () => {
  const admin = await login('CUSTOMER_CARE');
  const response = await send(admin, 'get', '/admin/delivery/sellers');
  expect(response.status).toBe(200);
  expect(response.body.data).toHaveLength(2);
  const csi = response.body.data.find(
    (s: { code: string }) => s.code === 'csi-grocery',
  );
  expect(csi.pickupAddress).toBe(
    '34 Doherty Street, Apongbon Market, Lagos Island, Lagos State',
  );
  expect(JSON.stringify(response.body)).not.toMatch(/Jofat|Ring Road|Oyo/);
  await prisma.seller.update({
    where: { id: csi.id },
    data: { active: false },
  });
  await seedSellers(prisma);
  expect(
    (await prisma.seller.findUniqueOrThrow({ where: { id: csi.id } })).active,
  ).toBe(false);
});
it('requests, prices and checks out with immutable per-seller fees included before payment', async () => {
  const f = await prepared(true);
  expect(f.quoted.body.data.quote.deliveryFee).toBe(640000);
  const read = await send(f.auth, 'get', `/delivery/requests/${f.id}`);
  expect(read.body).toEqual(f.quoted.body);
  const order = await checkout(f);
  expect(order.status).toBe(201);
  expect(order.body.data).toMatchObject({
    subtotal: 32000,
    serviceProtectionFee: 960,
    deliveryFee: 640000,
    total: 672960,
  });
  expect(order.body.data.shipments).toHaveLength(2);
  const own = await send(
    f.auth,
    'get',
    `/orders/${order.body.data.id}/shipments`,
  );
  expect(own.status).toBe(200);
  expect(own.body.data).toHaveLength(2);
  expect(own.body.data[1].snapshot.pickupAddress).toContain('Doherty');
  await prisma.seller.updateMany({ data: { pickupAddress: 'Changed later' } });
  expect(
    (await send(f.auth, 'get', `/orders/${order.body.data.id}/shipments`)).body,
  ).toEqual(own.body);
  expect(
    (await send(f.ops, 'get', '/admin/delivery/requests')).body.data.requests,
  ).toHaveLength(0);
  expect(
    (
      await send(
        f.ops,
        'get',
        `/admin/delivery/orders/${order.body.data.id}/shipments`,
      )
    ).body,
  ).toEqual(own.body);
});
it('keeps quoted prices fixed when configuration changes; rejects stale config edits', async () => {
  const f = await prepared();
  expect(
    (await send(f.ops, 'get', '/admin/delivery/pricing')).body.data,
  ).toEqual({ version: 1, rules: fixtureRules });
  expect(
    (
      await send(f.ops, 'put', '/admin/delivery/pricing', {
        expectedVersion: 1,
        rules: { ...fixtureRules, baseFare: 999999 },
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await send(f.ops, 'put', '/admin/delivery/pricing', {
        expectedVersion: 1,
        rules: fixtureRules,
      })
    ).status,
  ).toBe(409);
  expect((await checkout(f)).body.data.deliveryFee).toBe(320000);
});
it('allows configuring initially absent pricing but never invents missing rates', async () => {
  const admin = await login('SUPER_ADMIN');
  await prisma.deliveryPricing.deleteMany();
  expect((await send(admin, 'get', '/admin/delivery/pricing')).status).toBe(
    503,
  );
  expect(
    (
      await send(admin, 'put', '/admin/delivery/pricing', {
        expectedVersion: 0,
        rules: fixtureRules,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await send(admin, 'put', '/admin/delivery/pricing', {
        expectedVersion: 0,
        rules: fixtureRules,
      })
    ).status,
  ).toBe(409);
});
it('assigns products to sellers and refuses missing products/inactive sellers', async () => {
  const admin = await login('SUPER_ADMIN');
  const p = await product();
  expect(
    (
      await send(admin, 'patch', `/admin/delivery/products/${p.id}/seller`, {
        sellerId: onboardedSellers[1].id,
      })
    ).status,
  ).toBe(200);
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).sellerId,
  ).toBe(onboardedSellers[1].id);
  expect(
    (
      await send(
        admin,
        'patch',
        `/admin/delivery/products/${randomUUID()}/seller`,
        { sellerId: onboardedSellers[1].id },
      )
    ).status,
  ).toBe(404);
  await prisma.seller.update({
    where: { id: onboardedSellers[1].id },
    data: { active: false },
  });
  expect(
    (
      await send(admin, 'patch', `/admin/delivery/products/${p.id}/seller`, {
        sellerId: onboardedSellers[1].id,
      })
    ).status,
  ).toBe(404);
});
it('rejects unavailable/unassigned products and customer-supplied route or fee values', async () => {
  const auth = await login();
  const p = await product();
  const body = { destination, items: [{ productId: p.id, quantity: 1 }] };
  expect(
    (
      await send(auth, 'post', '/delivery/requests', {
        ...body,
        deliveryFee: 1,
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await send(auth, 'post', '/delivery/requests', {
        ...body,
        distanceMeters: 1,
      })
    ).status,
  ).toBe(400);
  await prisma.product.update({
    where: { id: p.id },
    data: { sellerId: null },
  });
  expect((await send(auth, 'post', '/delivery/requests', body)).body.code).toBe(
    'DELIVERY_SELLER_UNAVAILABLE',
  );
  await prisma.product.update({
    where: { id: p.id },
    data: { published: false },
  });
  expect((await send(auth, 'post', '/delivery/requests', body)).body.code).toBe(
    'DELIVERY_ITEMS_UNAVAILABLE',
  );
});
it('rejects absent, replaced, expired, unpriced and mismatched checkout quotes', async () => {
  const f = await prepared();
  expect(
    (
      await send(f.auth, 'post', '/orders', { customer, items: f.items }).set(
        'Idempotency-Key',
        randomUUID(),
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await send(f.auth, 'post', '/orders', {
        ...f.orderBody,
        customer: { ...customer, address: 'A different address' },
      }).set('Idempotency-Key', randomUUID())
    ).body.code,
  ).toBe('DELIVERY_QUOTE_MISMATCH');
  await send(f.ops, 'post', `/admin/delivery/requests/${f.id}/quote`, {
    routes: f.routes,
  });
  expect((await checkout(f)).body.code).toBe('DELIVERY_QUOTE_INVALID');
  f.orderBody.deliveryQuoteVersion = 2;
  await prisma.deliveryRequest.update({
    where: { id: f.id },
    data: { expiresAt: new Date(0) },
  });
  expect((await checkout(f)).body.code).toBe('DELIVERY_QUOTE_INVALID');
  await prisma.deliveryRequest.update({
    where: { id: f.id },
    data: { quote: undefined, version: 0 },
  });
  expect((await checkout(f)).status).toBe(409);
  expect(await prisma.order.count()).toBe(0);
  expect(await prisma.shipment.count()).toBe(0);
});
it('rejects changed seller assignment before checkout and hidden/inactive sellers at quote time', async () => {
  const f = await prepared();
  await prisma.product.update({
    where: { id: f.items[0]!.productId },
    data: { sellerId: onboardedSellers[1].id },
  });
  expect((await checkout(f)).body.code).toBe('DELIVERY_QUOTE_MISMATCH');
  await prisma.seller.update({
    where: { id: onboardedSellers[1].id },
    data: { active: false },
  });
  expect(
    (
      await send(f.ops, 'post', `/admin/delivery/requests/${f.id}/quote`, {
        routes: f.routes,
      })
    ).status,
  ).toBe(409);
});
it('consumes a quote once and preserves checkout idempotency on replay', async () => {
  const f = await prepared();
  const key = randomUUID();
  const results = await Promise.all([checkout(f, key), checkout(f, key)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
  expect(results[0]!.body).toEqual(results[1]!.body);
  expect((await checkout(f)).body.code).toBe('DELIVERY_QUOTE_INVALID');
  expect(
    (
      await send(f.ops, 'post', `/admin/delivery/requests/${f.id}/quote`, {
        routes: f.routes,
      })
    ).body.code,
  ).toBe('DELIVERY_QUOTE_USED');
  expect(await prisma.order.count()).toBe(1);
  expect(await prisma.shipment.count()).toBe(1);
});
it('tracks partial shipments and advances the order only when all seller shipments advance', async () => {
  const f = await prepared(true);
  const response = await checkout(f);
  const order = response.body.data;
  const [a, b] = order.shipments as { id: string }[];
  const shipped = {
    status: 'shipped',
    carrier: 'Manual Dispatch',
    trackingReference: 'TRACK-1',
  };
  expect(
    (await send(f.ops, 'patch', `/admin/delivery/shipments/${a!.id}`, shipped))
      .body.code,
  ).toBe('ORDER_NOT_FULFILLABLE');
  await prisma.order.update({
    where: { id: order.id },
    data: { paymentStatus: 'paid', status: 'processing', paidAt: new Date() },
  });
  expect(
    (
      await send(f.ops, 'patch', `/admin/delivery/shipments/${a!.id}`, {
        status: 'delivered',
      })
    ).status,
  ).toBe(409);
  const first = await send(
    f.ops,
    'patch',
    `/admin/delivery/shipments/${a!.id}`,
    shipped,
  );
  expect(first.status).toBe(200);
  expect(
    (await send(f.ops, 'patch', `/admin/delivery/shipments/${a!.id}`, shipped))
      .body,
  ).toEqual(first.body);
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status,
  ).toBe('processing');
  expect(
    (
      await send(f.ops, 'patch', `/admin/delivery/shipments/${b!.id}`, {
        ...shipped,
        trackingReference: 'TRACK-2',
      })
    ).status,
  ).toBe(200);
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status,
  ).toBe('shipped');
  await send(f.ops, 'patch', `/admin/delivery/shipments/${a!.id}`, {
    status: 'delivered',
  });
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status,
  ).toBe('shipped');
  await send(f.ops, 'patch', `/admin/delivery/shipments/${b!.id}`, {
    status: 'delivered',
  });
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status,
  ).toBe('delivered');
  expect(
    (await send(f.ops, 'patch', `/admin/delivery/shipments/${a!.id}`, shipped))
      .status,
  ).toBe(409);
});
it('rejects missing tracking details and conflicting retries, and keeps updates transactional', async () => {
  const f = await prepared();
  const order = (await checkout(f)).body.data;
  const id = order.shipments[0].id;
  await prisma.order.update({
    where: { id: order.id },
    data: { paymentStatus: 'paid', status: 'processing' },
  });
  expect(
    (
      await send(f.ops, 'patch', `/admin/delivery/shipments/${id}`, {
        status: 'shipped',
      })
    ).status,
  ).toBe(400);
  const original = repository.transaction;
  vi.spyOn(repository, 'transaction').mockImplementationOnce((work) =>
    original(async (tx) => {
      vi.spyOn(tx.order, 'update').mockImplementationOnce(() => {
        throw new Error('private database error');
      });
      return work(tx);
    }),
  );
  const body = {
    status: 'shipped',
    carrier: 'Dispatch',
    trackingReference: 'X',
  };
  expect(
    (await send(f.ops, 'patch', `/admin/delivery/shipments/${id}`, body))
      .status,
  ).toBe(500);
  expect(
    (await prisma.shipment.findUniqueOrThrow({ where: { id } })).status,
  ).toBe('pending');
  await send(f.ops, 'patch', `/admin/delivery/shipments/${id}`, body);
  expect(
    (
      await send(f.ops, 'patch', `/admin/delivery/shipments/${id}`, {
        ...body,
        trackingReference: 'Y',
      })
    ).status,
  ).toBe(409);
});
it('keeps customer requests/shipments private and requires MFA/operations roles for writes', async () => {
  const f = await prepared();
  const other = await login();
  const care = await login('CUSTOMER_CARE');
  const noMfa = await login('SUPER_ADMIN', false);
  expect((await send(other, 'get', `/delivery/requests/${f.id}`)).status).toBe(
    404,
  );
  expect(
    (
      await send(other, 'post', '/orders', f.orderBody).set(
        'Idempotency-Key',
        randomUUID(),
      )
    ).status,
  ).toBe(404);
  expect((await send(noMfa, 'get', '/admin/delivery/sellers')).status).toBe(
    403,
  );
  expect(
    (
      await send(care, 'post', `/admin/delivery/requests/${f.id}/quote`, {
        routes: f.routes,
      })
    ).status,
  ).toBe(403);
  const order = (await checkout(f)).body.data;
  expect(
    (await send(other, 'get', `/orders/${order.id}/shipments`)).status,
  ).toBe(404);
});
it.each([
  { routes: [] },
  {
    routes: [
      {
        sellerId: randomUUID(),
        distanceMeters: 1,
        durationSeconds: 1,
        pickupAt: '2035-01-01T12:00:00Z',
      },
    ],
  },
])('rejects missing or unrelated seller routes %#', async ({ routes }) => {
  const f = await prepared();
  expect(
    (
      await send(f.ops, 'post', `/admin/delivery/requests/${f.id}/quote`, {
        routes,
      })
    ).status,
  ).toBe(400);
});
it('rejects duplicate routes, past pickups, unsupported fees and closed MBZ hours', async () => {
  const f = await prepared();
  const path = `/admin/delivery/requests/${f.id}/quote`;
  expect(
    (await send(f.ops, 'post', path, { routes: [...f.routes, ...f.routes] }))
      .status,
  ).toBe(400);
  expect(
    (
      await send(f.ops, 'post', path, {
        routes: [{ ...f.routes[0], pickupAt: '2020-01-01T00:00:00Z' }],
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await send(f.ops, 'post', path, {
        routes: [{ ...f.routes[0], toll: true }],
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await send(f.ops, 'post', path, {
        routes: [{ ...f.routes[0], distanceMeters: -1 }],
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await send(f.ops, 'post', path, {
        routes: [
          {
            ...f.routes[0],
            pickupAt: pickupAt().replace('12:00:00', '22:00:00'),
          },
        ],
      })
    ).body.code,
  ).toBe('PICKUP_CLOSED');
});
const endpoints = [
  ['post', '/delivery/requests', 'create', false],
  ['get', '/delivery/requests/ID', 'read', false],
  ['get', '/orders/ID/shipments', 'shipments', false],
  ['get', '/admin/delivery/sellers', 'sellers', true],
  ['get', '/admin/delivery/pricing', 'pricing', true],
  ['put', '/admin/delivery/pricing', 'updatePricing', true],
  ['patch', '/admin/delivery/products/ID/seller', 'assign', true],
  ['get', '/admin/delivery/requests', 'queue', true],
  ['post', '/admin/delivery/requests/ID/quote', 'issue', true],
  ['get', '/admin/delivery/orders/ID/shipments', 'shipments', true],
  ['patch', '/admin/delivery/shipments/ID', 'updateShipment', true],
] as const;
it.each(endpoints)(
  'enforces authentication and strict inputs on %s %s',
  async (method, path, _fn, admin) => {
    const auth = await login(admin ? 'SUPER_ADMIN' : 'CUSTOMER');
    const actual = path.replace('ID', randomUUID());
    expect(
      (await send(null, method, actual, method === 'get' ? undefined : {}))
        .status,
    ).toBe(401);
    expect(
      (await send(auth, method, actual + '?unexpected=1', { unexpected: true }))
        .status,
    ).toBe(400);
    if (method !== 'get') {
      expect(
        (
          await send(auth, method, actual)
            .unset('X-CADNA-Client')
            .unset('X-CSRF-Token')
            .set('Cookie', auth.cookie)
            .send({})
        ).status,
      ).toBe(403);
      const care = await login('CUSTOMER_CARE');
      if (admin)
        expect((await send(care, method, actual, {})).status).toBe(403);
    }
  },
);
it.each(endpoints)(
  'sanitizes failures on %s %s',
  async (method, path, fn, admin) => {
    const auth = await login(admin ? 'SUPER_ADMIN' : 'CUSTOMER');
    const body =
      fn === 'create'
        ? { destination, items: [{ productId: randomUUID(), quantity: 1 }] }
        : fn === 'updatePricing'
          ? { expectedVersion: 1, rules: fixtureRules }
          : fn === 'assign'
            ? { sellerId: onboardedSellers[0].id }
            : fn === 'issue'
              ? {
                  routes: [
                    {
                      sellerId: onboardedSellers[0].id,
                      distanceMeters: 1,
                      durationSeconds: 1,
                      pickupAt: pickupAt(),
                    },
                  ],
                }
              : fn === 'updateShipment'
                ? { status: 'delivered' }
                : undefined;
    if (fn === 'sellers' || fn === 'queue')
      vi.spyOn(repository, fn).mockRejectedValueOnce(
        new Error('private credentials'),
      );
    else
      vi.spyOn(service, fn).mockRejectedValueOnce(
        new Error('private credentials'),
      );
    const result = await send(
      auth,
      method,
      path.replace('ID', randomUUID()),
      body,
    );
    expect(result.status).toBe(500);
    expect(result.body.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(result.body)).not.toContain('private');
  },
);
it('documents delivery security and requires a delivery quote in the checkout schema', async () => {
  const doc = (
    await request(createApp({ mode: 'development' })).get(
      '/api/docs/openapi.json',
    )
  ).body;
  expect(doc.paths['/api/v1/admin/delivery/pricing'].put.security).toEqual([
    { adminSession: [] },
  ]);
  expect(doc.paths['/api/v1/delivery/requests'].post.security).toEqual([
    { customerSession: [] },
  ]);
  expect(
    doc.paths['/api/v1/orders'].post.requestBody.content['application/json']
      .schema.required,
  ).toContain('deliveryQuoteId');
});
it('initializes Paystack with the grand total including all seller delivery fees', async () => {
  const f = await prepared(true);
  const order = (await checkout(f)).body.data;
  const fetcher = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementationOnce(async (_url, options) => {
      const body = JSON.parse(options!.body as string);
      expect(body.amount).toBe('672960');
      expect(body.currency).toBe('NGN');
      return new Response(
        JSON.stringify({
          status: true,
          data: {
            reference: body.reference,
            authorization_url: 'https://checkout.paystack.com/fixture',
          },
        }),
        { status: 200 },
      );
    });
  const payment = await send(f.auth, 'post', `/orders/${order.id}/payment`, {});
  expect(payment.status).toBe(200);
  expect(payment.body.data.amount).toBe(672960);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('rejects a grand total overflow caused by delivery fees without allocating stock', async () => {
  const f = await prepared();
  await prisma.product.update({
    where: { id: f.items[0]!.productId },
    data: {
      price: BigInt(Math.floor(Number.MAX_SAFE_INTEGER / 2)),
      originalPrice: BigInt(Math.floor(Number.MAX_SAFE_INTEGER / 2)),
    },
  });
  const result = await checkout(f);
  expect(result.status).toBe(400);
  expect(result.body.code).toBe('ORDER_TOTAL_TOO_LARGE');
  expect(await prisma.order.count()).toBe(0);
  expect(await prisma.shipment.count()).toBe(0);
  expect(
    (
      await prisma.product.findUniqueOrThrow({
        where: { id: f.items[0]!.productId },
      })
    ).stock,
  ).toBe(10);
});
it('updates simultaneous seller shipments without losing overall order progression', async () => {
  const f = await prepared(true);
  const order = (await checkout(f)).body.data;
  await prisma.order.update({
    where: { id: order.id },
    data: { paymentStatus: 'paid', status: 'processing' },
  });
  const results = await Promise.all(
    order.shipments.map((s: { id: string }) =>
      send(f.ops, 'patch', `/admin/delivery/shipments/${s.id}`, {
        status: 'shipped',
        carrier: 'Dispatch',
        trackingReference: s.id,
      }),
    ),
  );
  expect(results.map((r) => r.status)).toEqual([200, 200]);
  expect(
    (await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status,
  ).toBe('shipped');
});
it('rejects invalid pricing ranges and unauthorized updates to every operations endpoint', async () => {
  const ops = await login('OPERATIONS_LEAD');
  for (const rules of [
    { ...fixtureRules, perKm: -1 },
    { ...fixtureRules, baseFare: 1.5 },
    { ...fixtureRules, commissionBps: 10001 },
    { ...fixtureRules, adjustmentMode: 'invented' },
  ])
    expect(
      (
        await send(ops, 'put', '/admin/delivery/pricing', {
          expectedVersion: 1,
          rules,
        })
      ).status,
    ).toBe(400);
  const customer = await login();
  expect((await send(customer, 'get', '/admin/delivery/sellers')).status).toBe(
    401,
  );
});
it('uses MBZ consumer markup consistently in catalogue filters/sorting, cart and order accounting', async () => {
  const f = await prepared(true);
  const catalogue = await send(
    f.auth,
    'get',
    '/products?min=10500&max=11500&sort=price-asc',
  );
  expect(catalogue.status).toBe(200);
  expect(catalogue.body.data.items).toHaveLength(1);
  expect(catalogue.body.data.items[0].price).toBe(11000);
  const sorted = await send(f.auth, 'get', '/products?sort=price-asc');
  expect(sorted.body.data.items.map((p: { price: number }) => p.price)).toEqual(
    [10000, 11000],
  );
  const cart = await send(f.auth, 'post', '/cart/quote', { items: f.items });
  expect(cart.body.data).toMatchObject({
    subtotal: 32000,
    serviceProtectionFee: 960,
    total: 32960,
  });
  const order = (await checkout(f)).body.data;
  const lines = await prisma.orderItem.findMany({
    where: { orderId: order.id },
    orderBy: { position: 'asc' },
  });
  expect(lines[0]).toMatchObject({
    sellerId: onboardedSellers[0].id,
    unitPrice: 11000n,
    total: 22000n,
    sellerAmount: 20000n,
    commission: 2000n,
  });
  expect(lines[1]).toMatchObject({
    sellerId: onboardedSellers[1].id,
    unitPrice: 10000n,
    total: 10000n,
    sellerAmount: 9000n,
    commission: 1000n,
  });
  expect(JSON.stringify(order)).not.toContain('sellerAmount');
});
