import { randomUUID } from 'node:crypto';
import {
  checkoutQuote,
  deliverySetup,
  deliveryFee,
  fixtureSellerId,
} from './delivery-fixtures.js';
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
import { Prisma, type Role } from '@prisma/client';
import { createApp } from '@/app.js';
import { prisma } from '@/lib/prisma.js';
import { newSession } from '@/modules/auth/auth.session.js';
import * as repository from '@/modules/orders/orders.repository.js';
import { orderSchema } from '@/modules/orders/orders.schema.js';
import { migrateTestDatabase, resetTestDatabase } from './database.js';
const app = createApp({ rateLimit: 10000 });
let migrated = false;
beforeAll(() => {
  migrateTestDatabase();
  migrated = true;
});
const quotes = new Map<string, Promise<Record<string, unknown>>>();
beforeEach(async () => {
  quotes.clear();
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
const customer = {
  fullName: 'Ada Okafor',
  email: 'ada@example.test',
  phone: '+2348012345678',
  address: '12 Market Road',
  city: 'Ikeja',
  state: 'Lagos',
  instructions: 'Call on arrival',
};
async function session(role: Role = 'CUSTOMER') {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      fullName: 'Customer',
      passwordHash: 'unused fixture hash',
      role,
    },
  });
  const value = newSession(user, role !== 'CUSTOMER');
  await prisma.session.create({ data: value.data });
  return {
    user,
    cookie: `cadna_customer=${value.raw}`,
    csrf: value.data.csrfToken,
    raw: value.raw,
  };
}
type Login = Awaited<ReturnType<typeof session>>;
async function product(price = 12345n, stock = 10) {
  return prisma.product.create({
    data: {
      seller: { connect: { id: fixtureSellerId } },
      name: 'Product',
      description: 'Description',
      price,
      originalPrice: price,
      stock,
      published: true,
      category: {
        create: {
          name: 'Category',
          image: 'https://example.test/category.png',
        },
      },
      images: {
        create: [
          { position: 2, url: 'https://example.test/2.png' },
          { position: 1, url: 'https://example.test/1.png' },
        ],
      },
    },
  });
}
const body = (id: string = randomUUID(), quantity = 1) => ({
  customer,
  items: [{ productId: id, quantity }],
});
const post = async (
  login: Login,
  value: object,
  key: string = randomUUID(),
) => {
  const cacheKey = login.user.id + key.toLowerCase();
  if (!quotes.has(cacheKey))
    quotes.set(
      cacheKey,
      checkoutQuote(login.user.id, value as Record<string, unknown>),
    );
  const saved = await quotes.get(cacheKey)!;
  const augmented = {
    ...value,
    ...(saved.deliveryQuoteId && !('deliveryQuoteId' in value)
      ? {
          deliveryQuoteId: saved.deliveryQuoteId,
          deliveryQuoteVersion: saved.deliveryQuoteVersion,
        }
      : {}),
  };
  const response = await request(app)
    .post('/api/v1/orders')
    .set('Cookie', login.cookie)
    .set('X-CADNA-Client', 'web')
    .set('X-CSRF-Token', login.csrf)
    .set('Idempotency-Key', key)
    .send(augmented);
  if (response.status >= 400) quotes.delete(cacheKey);
  return response;
};
const get = (login: Login, path = '') =>
  request(app).get(`/api/v1/orders${path}`).set('Cookie', login.cookie);
it('creates a pending order from fresh prices and immutable snapshots in request order', async () => {
  const login = await session();
  const a = await product();
  const b = await product(10n);
  await prisma.product.update({ where: { id: a.id }, data: { price: 100n } });
  const response = await post(login, {
    customer: { ...customer, email: ' ADA@EXAMPLE.TEST ' },
    items: [
      { productId: b.id, quantity: 3 },
      { productId: a.id.toUpperCase(), quantity: 2 },
    ],
  });
  expect(response.status).toBe(201);
  const order = response.body.data;
  expect(orderSchema.safeParse(order).success).toBe(true);
  expect(new Date(order.paymentExpiresAt).getTime()).toBeGreaterThan(
    Date.now(),
  );
  expect(order.stockReleasedAt).toBeNull();
  expect(order).toMatchObject({
    customerId: login.user.id,
    status: 'pending',
    subtotal: 253,
    serviceProtectionFee: 8,
    total: 261 + deliveryFee,
    deliveryFee,
    customer,
    delivery: {
      address: customer.address,
      city: customer.city,
      state: customer.state,
    },
  });
  expect(order.reference).toMatch(/^CADNA-/);
  expect(
    order.items.map((item: { productId: string }) => item.productId),
  ).toEqual([b.id, a.id]);
  expect(order.items[1]).toMatchObject({
    image: 'https://example.test/1.png',
    unitPrice: 110,
    total: 220,
    variantId: 'default',
  });
  expect(response.headers['cache-control']).toBe('no-store');
  expect(JSON.stringify(order)).not.toMatch(
    /requestHash|idempotencyKey|passwordHash/,
  );
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: a.id } })).stock,
  ).toBe(8);
  await prisma.product.deleteMany();
  expect((await get(login, `/${order.id}`)).body.data).toEqual(order);
});
it('supports null images, free products, exact stock and maximum safe total', async () => {
  const login = await session();
  const a = await product(0n, 999);
  const maxSubtotal =
    (BigInt(Number.MAX_SAFE_INTEGER - deliveryFee) * 100n) / 103n;
  const base = (maxSubtotal * 10n) / 11n;
  const b = await product(base, 1);
  await prisma.productImage.deleteMany();
  const response = await post(login, {
    customer,
    items: [
      { productId: a.id, quantity: 999 },
      { productId: b.id, quantity: 1 },
    ],
  });
  expect(response.status).toBe(201);
  const consumer = base + (base + 9n) / 10n;
  const expected =
    consumer + (consumer * 3n + 99n) / 100n + BigInt(deliveryFee);
  expect(response.body.data.total).toBe(Number(expected));
  expect(response.body.data.total).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER);
  expect(response.body.data.items[0].image).toBeNull();
  expect(await prisma.product.count({ where: { stock: 0 } })).toBe(2);
});
it('replays a normalized request after stock and catalogue change without another decrement', async () => {
  const login = await session();
  const p = await product(100n, 1);
  const key = randomUUID();
  const first = await post(login, body(p.id), key);
  await prisma.product.delete({ where: { id: p.id } });
  const replay = await post(
    login,
    {
      customer,
      items: [
        { productId: p.id.toUpperCase(), variantId: 'default', quantity: 1 },
      ],
    },
    key.toUpperCase(),
  );
  expect(first.status).toBe(201);
  expect(replay.status).toBe(200);
  expect(replay.body).toEqual(first.body);
  expect(await prisma.order.count()).toBe(1);
});
it('rejects a reused key with changed input and scopes keys to each customer', async () => {
  const a = await session();
  const b = await session();
  const p = await product();
  const key = randomUUID();
  expect((await post(a, body(p.id), key)).status).toBe(201);
  const conflict = await post(a, body(p.id, 2), key);
  expect(conflict.status).toBe(409);
  expect(conflict.body.code).toBe('IDEMPOTENCY_CONFLICT');
  expect((await post(b, body(p.id), key)).status).toBe(201);
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).stock,
  ).toBe(8);
});
it('creates exactly one order for simultaneous identical retries', async () => {
  const login = await session();
  const p = await product(100n, 1);
  const key = randomUUID();
  const results = await Promise.all([
    post(login, body(p.id), key),
    post(login, body(p.id), key),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
  expect(results[0]!.body).toEqual(results[1]!.body);
  expect(await prisma.order.count()).toBe(1);
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).stock,
  ).toBe(0);
});
it('rejects concurrent different payloads using one key without consuming losing stock', async () => {
  const login = await session();
  const a = await product(100n, 1);
  const b = await product(100n, 1);
  const key = randomUUID();
  // Both contenders need valid, independent quotes. Sharing the first quote
  // made the second payload fail delivery validation if it arrived first.
  const [aBody, bBody] = await Promise.all([
    checkoutQuote(login.user.id, body(a.id)),
    checkoutQuote(login.user.id, body(b.id)),
  ]);
  const results = await Promise.all([
    post(login, aBody, key),
    post(login, bBody, key),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(results.find((r) => r.status === 409)!.body.code).toBe(
    'IDEMPOTENCY_CONFLICT',
  );
  expect(await prisma.order.count()).toBe(1);
  expect(
    (await prisma.product.aggregate({ _sum: { stock: true } }))._sum.stock,
  ).toBe(1);
});
it('prevents overselling the last unit across competing customers', async () => {
  const a = await session();
  const b = await session();
  const p = await product(100n, 1);
  const results = await Promise.all([post(a, body(p.id)), post(b, body(p.id))]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(await prisma.order.count()).toBe(1);
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).stock,
  ).toBe(0);
});
it('rolls back the order and all stock when a later stock update fails', async () => {
  const login = await session();
  const a = await product();
  const b = await product();
  const original = repository.orderTransaction;
  vi.spyOn(repository, 'orderTransaction').mockImplementationOnce((work) =>
    original(async (tx) => {
      const update = tx.product.updateMany.bind(tx.product);
      let calls = 0;
      vi.spyOn(tx.product, 'updateMany').mockImplementation((args) => {
        if (++calls === 2) throw new Error('secret database details');
        return update(args);
      });
      return work(tx);
    }),
  );
  const response = await post(login, {
    customer,
    items: [
      { productId: a.id, quantity: 2 },
      { productId: b.id, quantity: 2 },
    ],
  });
  expect(response.status).toBe(500);
  expect(response.body.code).toBe('INTERNAL_ERROR');
  expect(JSON.stringify(response.body)).not.toContain('secret');
  expect(await prisma.order.count()).toBe(0);
  expect(await prisma.orderItem.count()).toBe(0);
  expect(await prisma.product.count({ where: { stock: 10 } })).toBe(2);
});
it('reports missing, hidden and insufficient-stock lines without partial writes; failed keys can retry', async () => {
  const login = await session();
  const draft = await product();
  const hidden = await product();
  const low = await product(1n, 0);
  const good = await product();
  const key = randomUUID();
  await prisma.product.update({
    where: { id: draft.id },
    data: { published: false },
  });
  await prisma.category.update({
    where: { id: hidden.categoryId },
    data: { active: false },
  });
  const response = await post(
    login,
    {
      customer,
      items: [draft.id, hidden.id, randomUUID(), low.id, good.id].map(
        (productId) => ({ productId, quantity: 1 }),
      ),
    },
    key,
  );
  expect(response.status).toBe(409);
  expect(response.body.code).toBe('ORDER_UNAVAILABLE');
  expect(Object.keys(response.body.fieldErrors)).toEqual([
    'body.items.0.productId',
    'body.items.1.productId',
    'body.items.2.productId',
    'body.items.3.quantity',
  ]);
  expect(await prisma.order.count()).toBe(0);
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: good.id } })).stock,
  ).toBe(10);
  expect((await post(login, body(good.id), key)).status).toBe(201);
});
it.each(['line', 'sum'])(
  'rejects %s money overflow without stock changes',
  async (kind) => {
    const login = await session();
    const a = await product(BigInt(Number.MAX_SAFE_INTEGER));
    const b = await product(1n);
    const response = await post(login, {
      customer,
      items:
        kind === 'line'
          ? [{ productId: a.id, quantity: 2 }]
          : [
              { productId: a.id, quantity: 1 },
              { productId: b.id, quantity: 1 },
            ],
    });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('ORDER_TOTAL_TOO_LARGE');
    expect(await prisma.order.count()).toBe(0);
    expect(await prisma.product.count({ where: { stock: 10 } })).toBe(2);
  },
);
it.each([
  {},
  { ...body(), customer: undefined },
  { ...body(), items: [] },
  { ...body(), total: 1 },
  { ...body(), customerId: randomUUID() },
  { ...body(), status: 'delivered' },
  { ...body(), items: [{ productId: 'bad', quantity: 1 }] },
  ...[0, -1, 1.5, 1000, '1'].map((quantity) => ({
    ...body(),
    items: [{ productId: randomUUID(), quantity }],
  })),
  {
    ...body(),
    items: [{ productId: randomUUID(), quantity: 1, variantId: 'red' }],
  },
  {
    ...body(),
    items: [{ productId: randomUUID(), quantity: 1, unitPrice: 1 }],
  },
  {
    ...body(),
    items: Array.from({ length: 101 }, () => ({
      productId: randomUUID(),
      quantity: 1,
    })),
  },
  ...[
    { fullName: 'A' },
    { email: 'bad' },
    { phone: '+123' },
    { address: '' },
    { city: ' ' },
    { state: '' },
    { instructions: 'x'.repeat(1001) },
    { extra: true },
  ].map((change) => ({ ...body(), customer: { ...customer, ...change } })),
])('rejects invalid checkout input %#', async (value) => {
  const login = await session();
  const response = await post(login, value);
  expect(response.status).toBe(400);
  expect(response.body.code).toBe('VALIDATION_ERROR');
  expect(await prisma.order.count()).toBe(0);
});
it('rejects duplicate product IDs after case normalization', async () => {
  const login = await session();
  const id = randomUUID();
  expect(
    (
      await post(login, {
        customer,
        items: [
          { productId: id, quantity: 1 },
          { productId: id.toUpperCase(), quantity: 1 },
        ],
      })
    ).status,
  ).toBe(400);
});
it.each([undefined, '', 'not-a-uuid', `${randomUUID()}, ${randomUUID()}`])(
  'requires a UUID idempotency header: %s',
  async (key) => {
    const login = await session();
    const req = request(app)
      .post('/api/v1/orders')
      .set('Cookie', login.cookie)
      .set('X-CADNA-Client', 'web')
      .set('X-CSRF-Token', login.csrf);
    if (key !== undefined) req.set('Idempotency-Key', key);
    const response = await req.send(body());
    expect(response.status).toBe(400);
    expect(response.body.fieldErrors['headers.idempotency-key']).toBeDefined();
  },
);
it('requires client and CSRF headers and rejects unknown checkout queries', async () => {
  const login = await session();
  const base = (path = '') =>
    request(app)
      .post(`/api/v1/orders${path}`)
      .set('Cookie', login.cookie)
      .set('Idempotency-Key', randomUUID());
  expect(
    (await base().set('X-CSRF-Token', login.csrf).send(body())).status,
  ).toBe(403);
  expect((await base().set('X-CADNA-Client', 'web').send(body())).status).toBe(
    403,
  );
  expect(
    (
      await base()
        .set('X-CADNA-Client', 'web')
        .set('X-CSRF-Token', '0'.repeat(64))
        .send(body())
    ).status,
  ).toBe(403);
  expect(
    (
      await base('?extra=1')
        .set('X-CADNA-Client', 'web')
        .set('X-CSRF-Token', login.csrf)
        .send(body())
    ).status,
  ).toBe(400);
});
it.each(['create', 'list', 'detail'])(
  'requires a valid customer session for %s',
  async (endpoint) => {
    const send = (cookie?: string) => {
      const req =
        endpoint === 'create'
          ? request(app)
              .post('/api/v1/orders')
              .set('X-CADNA-Client', 'web')
              .send(body())
          : request(app).get(
              `/api/v1/orders${endpoint === 'detail' ? '/' + randomUUID() : ''}`,
            );
      if (cookie) req.set('Cookie', cookie);
      return req;
    };
    expect((await send()).status).toBe(401);
    const admin = await session('SUPER_ADMIN');
    expect((await send(admin.cookie)).status).toBe(403);
    expect((await send(`cadna_admin=${admin.raw}`)).status).toBe(401);
    const login = await session();
    await prisma.session.updateMany({
      where: { userId: login.user.id },
      data: { expiresAt: new Date(0) },
    });
    expect((await send(login.cookie)).status).toBe(401);
  },
);
it('returns only owned orders and hides another customer order behind 404', async () => {
  const a = await session();
  const b = await session();
  const p = await product();
  const order = (await post(a, body(p.id))).body.data;
  const own = await get(a);
  expect(own.status).toBe(200);
  expect(own.body.data.orders).toEqual([order]);
  expect((await get(b)).body.data).toEqual({
    orders: [],
    total: 0,
    page: 1,
    pages: 1,
  });
  const denied = await get(b, `/${order.id}`);
  const missing = await get(b, `/${randomUUID()}`);
  expect(denied.status).toBe(404);
  expect(denied.body).toEqual(missing.body);
  expect((await get(a, `/${order.id.toUpperCase()}`)).body.data).toEqual(order);
});
it('paginates deterministically with 20 orders per page and clamps high pages', async () => {
  const login = await session();
  const p = await product();
  await post(login, body(p.id));
  const original = await prisma.order.findFirstOrThrow();
  const {
    deliveryRequestId: _deliveryRequestId,
    id: _id,
    reference: _reference,
    idempotencyKey: _key,
    ...copy
  } = original;
  void _deliveryRequestId;
  void _id;
  void _reference;
  void _key;
  await prisma.order.createMany({
    data: Array.from({ length: 21 }, (_, i) => ({
      ...copy,
      id: randomUUID(),
      reference: `fixture-${i}`,
      idempotencyKey: randomUUID(),
      createdAt: new Date(Date.UTC(2020, 0, i + 1)),
    })),
  });
  const first = await get(login);
  const second = await get(login, '?page=2');
  const high = await get(login, '?page=1000000');
  expect(first.body.data).toMatchObject({ total: 22, page: 1, pages: 2 });
  expect(first.body.data.orders).toHaveLength(20);
  expect(first.body.data.orders[0].id).toBe(original.id);
  expect(second.body.data.orders).toHaveLength(2);
  expect(high.body).toEqual(second.body);
  expect(
    new Set(
      [...first.body.data.orders, ...second.body.data.orders].map(
        (o: { id: string }) => o.id,
      ),
    ).size,
  ).toBe(22);
});
it.each([
  '?page=0',
  '?page=-1',
  '?page=1.5',
  '?page=1000001',
  '?page=1&page=2',
  '?customerId=other',
])('rejects invalid list query %s', async (query) => {
  expect((await get(await session(), query)).status).toBe(400);
});
it('rejects invalid detail params, queries and read bodies', async () => {
  const login = await session();
  expect((await get(login, '/bad')).status).toBe(400);
  expect((await get(login, `/${randomUUID()}?extra=1`)).status).toBe(400);
  expect((await get(login).send({ extra: true })).status).toBe(400);
  expect(
    (await get(login, `/${randomUUID()}`).send({ extra: true })).status,
  ).toBe(400);
});
it.each(['create', 'list', 'detail'])(
  'sanitizes repository failure for %s',
  async (endpoint) => {
    const login = await session();
    const method =
      endpoint === 'create'
        ? 'orderTransaction'
        : endpoint === 'list'
          ? 'listOwned'
          : 'findOwned';
    vi.spyOn(repository, method).mockRejectedValueOnce(
      new Error('secret credentials'),
    );
    const response =
      endpoint === 'create'
        ? await post(login, body())
        : await get(login, endpoint === 'detail' ? '/' + randomUUID() : '');
    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      success: false,
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
      fieldErrors: {},
    });
  },
);
it('retries transaction deadlocks and returns a controlled conflict if retries exhaust', async () => {
  const login = await session();
  const p = await product();
  const deadlock = new Prisma.PrismaClientKnownRequestError('deadlock', {
    code: 'P2034',
    clientVersion: 'test',
  });
  const spy = vi
    .spyOn(repository, 'orderTransaction')
    .mockRejectedValueOnce(deadlock);
  expect((await post(login, body(p.id))).status).toBe(201);
  expect(spy).toHaveBeenCalledTimes(2);
  spy.mockRejectedValue(deadlock);
  const response = await post(login, body(p.id));
  expect(response.status).toBe(409);
  expect(response.body.code).toBe('CHECKOUT_RETRY');
  expect(await prisma.order.count()).toBe(1);
});
it('enforces money and quantity constraints in MariaDB', async () => {
  const login = await session();
  const p = await product();
  const order = (await post(login, body(p.id))).body.data;
  await expect(
    prisma.order.update({
      where: { id: order.id },
      data: { total: BigInt(Number.MAX_SAFE_INTEGER) + 1n },
    }),
  ).rejects.toThrow();
  await expect(
    prisma.orderItem.updateMany({
      where: { orderId: order.id },
      data: { quantity: 0 },
    }),
  ).rejects.toThrow();
  await expect(
    prisma.orderItem.updateMany({
      where: { orderId: order.id },
      data: { total: 1n },
    }),
  ).rejects.toThrow();
});
it('publishes secured order contracts and input headers in generated OpenAPI', async () => {
  const response = await request(createApp({ mode: 'development' })).get(
    '/api/docs/openapi.json',
  );
  const paths = response.body.paths;
  const post = paths['/api/v1/orders'].post;
  expect(post.security).toEqual([{ customerSession: [] }]);
  expect(post.parameters.map((p: { name: string }) => p.name)).toContain(
    'Idempotency-Key',
  );
  expect(post.responses['201']).toBeDefined();
  expect(post.responses['409']).toBeDefined();
  expect(paths['/api/v1/orders'].get.security).toEqual(post.security);
  expect(paths['/api/v1/orders/{id}'].get.responses['404']).toBeDefined();
});

it('retries a raw-query MariaDB deadlock', async () => {
  const login = await session();
  const p = await product();
  vi.spyOn(repository, 'orderTransaction').mockRejectedValueOnce(
    new Prisma.PrismaClientKnownRequestError('deadlock', {
      code: 'P2010',
      clientVersion: 'test',
      meta: { code: '1213' },
    }),
  );
  expect((await post(login, body(p.id))).status).toBe(201);
  expect(await prisma.order.count()).toBe(1);
});
it('handles overlapping multi-product checkouts in reversed request order', async () => {
  const login = await session();
  const a = await product(100n, 2);
  const b = await product(100n, 2);
  await prisma.product.update({
    where: { id: b.id },
    data: { categoryId: a.categoryId },
  });
  const first = {
    customer,
    items: [
      { productId: a.id, quantity: 1 },
      { productId: b.id, quantity: 1 },
    ],
  };
  const results = await Promise.all([
    post(login, first),
    post(login, { ...first, items: [...first.items].reverse() }),
  ]);
  expect(results.map((r) => r.status)).toEqual([201, 201]);
  expect(await prisma.order.count()).toBe(2);
  expect(await prisma.product.count({ where: { stock: 0 } })).toBe(2);
});
