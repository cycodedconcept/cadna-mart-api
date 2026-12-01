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
import { createApp } from '@/app.js';
import { prisma } from '@/lib/prisma.js';
import * as repository from '@/modules/cart/cart.repository.js';
import { quoteSchema } from '@/modules/cart/cart.schema.js';
import { migrateTestDatabase, resetTestDatabase } from './database.js';
const app = createApp({ rateLimit: 10000 });
let migrated = false;
beforeAll(() => {
  migrateTestDatabase();
  migrated = true;
});
beforeEach(resetTestDatabase);
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  try {
    if (migrated) await resetTestDatabase();
  } finally {
    await prisma.$disconnect();
  }
});
const post = (body: unknown) =>
  request(app)
    .post('/api/v1/cart/quote')
    .set('X-CADNA-Client', 'web')
    .send(body as object);
const line = (productId: string = randomUUID(), quantity = 1) => ({
  productId,
  quantity,
});
async function product(price = 12345n, stock = 10) {
  const category = await prisma.category.create({
    data: { name: 'Category', image: 'https://example.test/c.png' },
  });
  return prisma.product.create({
    data: {
      categoryId: category.id,
      name: 'Product',
      description: 'Description',
      price,
      originalPrice: price,
      stock,
      published: true,
    },
  });
}
it('quotes an empty guest cart without a session or CSRF token', async () => {
  const response = await post({ items: [] });
  expect(response.status).toBe(200);
  expect(response.body).toEqual({
    success: true,
    data: { items: [], subtotal: 0, serviceProtectionFee: 0, total: 0 },
  });
  expect(response.headers['cache-control']).toBe('no-store');
});
it('uses current server prices, request order and first ordered image without changing stock', async () => {
  const a = await product();
  const b = await product(10n);
  await prisma.productImage.createMany({
    data: [
      { productId: a.id, position: 2, url: 'https://example.test/2.png' },
      { productId: a.id, position: 1, url: 'https://example.test/1.png' },
    ],
  });
  const response = await post({
    items: [
      line(b.id, 3),
      { ...line(a.id.toUpperCase(), 2), variantId: 'default' },
    ],
  });
  expect(response.status).toBe(200);
  expect(quoteSchema.safeParse(response.body.data).success).toBe(true);
  expect(response.body.data).toEqual({
    items: [
      {
        productId: b.id,
        variantId: 'default',
        quantity: 3,
        name: 'Product',
        image: null,
        unitPrice: 10,
        total: 30,
      },
      {
        productId: a.id,
        variantId: 'default',
        quantity: 2,
        name: 'Product',
        image: 'https://example.test/1.png',
        unitPrice: 12345,
        total: 24690,
      },
    ],
    subtotal: 24720,
    serviceProtectionFee: 742,
    total: 25462,
  });
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: a.id } })).stock,
  ).toBe(10);
  await prisma.product.update({ where: { id: a.id }, data: { price: 100n } });
  expect((await post({ items: [line(a.id, 2)] })).body.data.total).toBe(206);
});
it('accepts free products, exact stock and the maximum safe total', async () => {
  const free = await product(0n, 999);
  const max = await product(8744853645379602n, 1);
  const response = await post({ items: [line(free.id, 999), line(max.id)] });
  expect(response.status).toBe(200);
  expect(response.body.data.total).toBe(Number.MAX_SAFE_INTEGER);
});
it('reports all unavailable lines without revealing hidden product details or partial totals', async () => {
  const draft = await product();
  await prisma.product.update({
    where: { id: draft.id },
    data: { published: false },
  });
  const hidden = await product();
  await prisma.category.update({
    where: { id: hidden.categoryId },
    data: { active: false },
  });
  const empty = await product(1n, 0);
  const low = await product(1n, 1);
  const response = await post({
    items: [
      line(draft.id),
      line(hidden.id),
      line(),
      line(empty.id),
      line(low.id, 2),
    ],
  });
  expect(response.status).toBe(409);
  expect(response.body).toEqual({
    success: false,
    code: 'CART_UNAVAILABLE',
    message: 'Cart contains unavailable items',
    fieldErrors: {
      'body.items.0.productId': ['Product unavailable'],
      'body.items.1.productId': ['Product unavailable'],
      'body.items.2.productId': ['Product unavailable'],
      'body.items.3.quantity': ['Only 0 available'],
      'body.items.4.quantity': ['Only 1 available'],
    },
  });
});
it.each(['line', 'sum'])(
  'rejects %s overflow with a controlled error',
  async (kind) => {
    const a = await product(BigInt(Number.MAX_SAFE_INTEGER));
    const b = await product(1n);
    const response = await post({
      items: kind === 'line' ? [line(a.id, 2)] : [line(a.id), line(b.id)],
    });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('CART_TOTAL_TOO_LARGE');
  },
);
it.each([
  {},
  { items: null },
  { items: {} },
  { items: [null] },
  { items: [{ quantity: 1 }] },
  { items: [{ productId: 'bad', quantity: 1 }] },
  ...[0, -1, 1.5, 1000, '1', null, Number.MAX_SAFE_INTEGER + 1].map(
    (quantity) => ({ items: [{ productId: randomUUID(), quantity }] }),
  ),
  { items: [{ productId: randomUUID() }] },
  { items: [{ ...line(), variantId: 'red' }] },
  { items: [{ ...line(), unitPrice: 1 }] },
  { items: [], total: 1 },
  { items: [], customerId: randomUUID() },
  { items: Array.from({ length: 101 }, () => line()) },
])('rejects invalid or untrusted body %#', async (body) => {
  const response = await post(body);
  expect(response.status).toBe(400);
  expect(response.body.code).toBe('VALIDATION_ERROR');
});
it('rejects duplicate products including differently cased UUIDs', async () => {
  const id = randomUUID();
  const response = await post({ items: [line(id), line(id.toUpperCase())] });
  expect(response.status).toBe(400);
  expect(response.body.fieldErrors['body.items.1.productId']).toBeDefined();
});
it('rejects unknown query parameters and missing or malformed JSON', async () => {
  expect(
    (
      await request(app)
        .post('/api/v1/cart/quote?extra=1')
        .set('X-CADNA-Client', 'web')
        .send({ items: [] })
    ).status,
  ).toBe(400);
  expect(
    (await request(app).post('/api/v1/cart/quote').set('X-CADNA-Client', 'web'))
      .status,
  ).toBe(400);
  const malformed = await request(app)
    .post('/api/v1/cart/quote')
    .set('X-CADNA-Client', 'web')
    .set('Content-Type', 'application/json')
    .send('{');
  expect(malformed.body.code).toBe('INVALID_JSON');
});
it.each([undefined, 'mobile', 'web, web'])(
  'requires the exact client header %s',
  async (header) => {
    const req = request(app).post('/api/v1/cart/quote');
    if (header) req.set('X-CADNA-Client', header);
    const response = await req.send({ items: [] });
    expect(response.status).toBe(403);
    expect(response.body.code).toBe('CLIENT_HEADER_REQUIRED');
  },
);
it('sanitizes database failures', async () => {
  vi.spyOn(repository, 'quoteProducts').mockRejectedValueOnce(
    new Error('secret credentials'),
  );
  const response = await post({ items: [line()] });
  expect(response.status).toBe(500);
  expect(response.body).toEqual({
    success: false,
    code: 'INTERNAL_ERROR',
    message: 'Internal server error',
    fieldErrors: {},
  });
});
it('enforces global rate limits', async () => {
  const limited = createApp({ rateLimit: 1 });
  const send = () =>
    request(limited)
      .post('/api/v1/cart/quote')
      .set('X-CADNA-Client', 'web')
      .send({ items: [] });
  expect((await send()).status).toBe(200);
  expect((await send()).status).toBe(429);
});
it('publishes the public quote request and response in generated OpenAPI', async () => {
  const response = await request(createApp({ mode: 'development' })).get(
    '/api/docs/openapi.json',
  );
  const operation = response.body.paths['/api/v1/cart/quote'].post;
  expect(operation.security).toEqual([]);
  expect(
    operation.requestBody.content['application/json'].schema.properties.items
      .maxItems,
  ).toBe(100);
  expect(operation.parameters[0].name).toBe('X-CADNA-Client');
  expect(operation.responses['409']).toBeDefined();
});
