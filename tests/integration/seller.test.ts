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
import sharp from 'sharp';
import type { Role } from '@prisma/client';
import { prisma } from '@/lib/prisma.js';
import { createApp } from '@/app.js';
import { newSession } from '@/modules/auth/auth.session.js';
import {
  digest,
  hashPassword,
  opaqueToken,
  unseal,
} from '@/modules/auth/auth.crypto.js';
import { onboardedSellers, seedSellers } from '@/modules/delivery/sellers.js';
import * as products from '@/modules/seller/seller.products.js';
import * as images from '@/modules/seller/seller.images.js';
import * as auth from '@/modules/seller/seller.auth.js';
import * as authService from '@/modules/auth/auth.service.js';
import * as repository from '@/modules/seller/seller.repository.js';
import * as management from '@/modules/management/management.service.js';
import { checkoutQuote } from './delivery-fixtures.js';
import { migrateTestDatabase, resetTestDatabase } from './database.js';
let app = createApp({ rateLimit: 100000 });
const password = 'Seller-test-password-123!';
const first = onboardedSellers[0].id,
  second = onboardedSellers[1].id;
let passwordHash: string, png: Buffer, categoryId: string, imageId: string;
let migrated = false;
beforeAll(async () => {
  migrateTestDatabase();
  migrated = true;
  passwordHash = await hashPassword(password);
  png = await sharp({
    create: { width: 16, height: 16, channels: 3, background: '#ff0000' },
  })
    .png()
    .toBuffer();
});
beforeEach(async () => {
  app = createApp({ rateLimit: 100000 });
  await resetTestDatabase();
  await seedSellers(prisma);
  categoryId = (
    await prisma.category.create({
      data: { name: 'Groceries', image: 'https://example.test/category.png' },
    })
  ).id;
  imageId = (await images.upload(first, png, 'image/png')).id;
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  try {
    if (migrated) await resetTestDatabase();
  } finally {
    await prisma.$disconnect();
  }
});
async function login(
  role: Role = 'SELLER',
  sellerId: string = first,
  mfa = true,
) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      fullName: 'Seller User',
      passwordHash,
      role,
      ...(role === 'SELLER' ? { sellerId } : {}),
    },
  });
  const session = newSession(user, !['SELLER', 'CUSTOMER'].includes(role));
  session.data.mfaVerified = !['SELLER', 'CUSTOMER'].includes(role) && mfa;
  await prisma.session.create({ data: session.data });
  return {
    user,
    raw: session.raw,
    cookie: `cadna_${role === 'SELLER' ? 'seller' : role === 'CUSTOMER' ? 'customer' : 'admin'}=${session.raw}`,
    csrf: session.data.csrfToken,
  };
}
type Login = Awaited<ReturnType<typeof login>>;
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
function send(auth: Login | null, method: Method, path: string, body?: object) {
  const req = request(app)[method]('/api/v1' + path);
  if (auth) req.set('Cookie', auth.cookie).set('X-CSRF-Token', auth.csrf);
  if (method !== 'get') req.set('X-CADNA-Client', 'web');
  if (body !== undefined) req.send(body);
  return req;
}
function fields() {
  return {
    name: 'Rice 5kg',
    categoryId,
    price: 100000,
    originalPrice: 120000,
    description: 'A sealed bag of rice.',
    imageIds: [imageId],
    specifications: { Weight: '5 kg' },
  };
}
async function draft(sellerId = first) {
  return products.create(sellerId, { ...fields(), stock: 10 });
}
async function pending() {
  const p = await draft();
  return products.submit(p.id, first, p.version);
}
const path = (id: string) => `/seller/products/${id}`;
it('invites a seller, consumes invitation once and signs in with a separate cookie', async () => {
  const ops = await login('OPERATIONS_LEAD');
  const body = {
    sellerId: first,
    email: 'new-seller@example.test',
    fullName: 'MBZ Manager',
  };
  const invited = await send(ops, 'post', '/admin/seller-invitations', body);
  expect(invited.status).toBe(201);
  expect(
    await prisma.sellerInvitation.findUnique({
      where: { tokenHash: invited.body.data.token },
    }),
  ).toBeNull();
  const accepted = await send(null, 'post', '/seller/auth/accept-invitation', {
    token: invited.body.data.token,
    password,
    confirmPassword: password,
  });
  expect(accepted.status).toBe(201);
  expect(
    (
      await send(null, 'post', '/seller/auth/accept-invitation', {
        token: invited.body.data.token,
        password,
        confirmPassword: password,
      })
    ).status,
  ).toBe(400);
  const signed = await send(null, 'post', '/seller/auth/login', {
    email: body.email,
    password,
  });
  expect(signed.status).toBe(200);
  expect(signed.body.data.sellerId).toBe(first);
  expect(signed.headers['set-cookie']![0]!).toMatch(/^cadna_seller=.*HttpOnly/);
  const cookie = signed.headers['set-cookie']![0]!.split(';')[0]!;
  expect(
    (
      await request(app)
        .get('/api/v1/seller/auth/session')
        .set('Cookie', cookie)
    ).body,
  ).toEqual(signed.body);
  const loggedOut = await request(app)
    .post('/api/v1/seller/auth/logout')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', signed.body.data.csrfToken)
    .set('X-CADNA-Client', 'web');
  expect(loggedOut.status).toBe(200);
  expect(
    (
      await request(app)
        .get('/api/v1/seller/auth/session')
        .set('Cookie', cookie)
    ).status,
  ).toBe(401);
});
it('invalidates replaced, expired and suspended invitations; serializes simultaneous acceptance', async () => {
  const body = {
    sellerId: first,
    email: 'new@example.test',
    fullName: 'New Seller',
  };
  const a = await auth.invite(body),
    b = await auth.invite(body);
  await expect(auth.accept(a.token, password)).rejects.toMatchObject({
    code: 'INVALID_INVITATION',
  });
  const result = await Promise.allSettled([
    auth.accept(b.token, password),
    auth.accept(b.token, password),
  ]);
  expect(result.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  await expect(auth.invite(body)).rejects.toMatchObject({
    code: 'EMAIL_IN_USE',
  });
  const c = await auth.invite({ ...body, email: 'expire@example.test' });
  await prisma.sellerInvitation.update({
    where: { tokenHash: digest(c.token) },
    data: { expiresAt: new Date(0) },
  });
  await expect(auth.accept(c.token, password)).rejects.toMatchObject({
    code: 'INVALID_INVITATION',
  });
  const d = await auth.invite({ ...body, email: 'suspend@example.test' });
  await prisma.seller.update({ where: { id: first }, data: { active: false } });
  await expect(auth.accept(d.token, password)).rejects.toMatchObject({
    code: 'INVALID_INVITATION',
  });
  await expect(
    auth.invite({ ...body, email: 'other@example.test' }),
  ).rejects.toMatchObject({ code: 'SELLER_NOT_FOUND' });
});
it('isolates seller, customer and admin credentials, cookies, recovery and MFA', async () => {
  const seller = await login(),
    customer = await login('CUSTOMER'),
    admin = await login('SUPER_ADMIN');
  for (const prefix of ['/auth', '/admin/auth'])
    expect(
      (
        await send(null, 'post', prefix + '/login', {
          email: seller.user.email,
          password,
        })
      ).status,
    ).toBe(401);
  for (const other of [customer, admin])
    expect(
      (
        await send(null, 'post', '/seller/auth/login', {
          email: other.user.email,
          password,
        })
      ).status,
    ).toBe(401);
  expect(
    (
      await send(null, 'post', '/seller/auth/login', {
        email: seller.user.email,
        password: 'Wrong-password!123',
      })
    ).status,
  ).toBe(401);
  expect(
    (
      await send(
        { ...seller, cookie: `cadna_admin=${seller.raw}` },
        'get',
        '/admin/sellers',
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await send(
        { ...seller, cookie: `cadna_customer=${seller.raw}` },
        'get',
        '/account/profile',
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await send(
        { ...admin, cookie: `cadna_seller=${admin.raw}` },
        'get',
        '/seller/products',
      )
    ).status,
  ).toBe(403);
  for (const prefix of ['/auth', '/admin/auth'])
    expect(
      (
        await send(null, 'post', prefix + '/forgot-password', {
          email: seller.user.email,
        })
      ).status,
    ).toBe(202);
  expect(await prisma.mailJob.count()).toBe(0);
  const raw = opaqueToken();
  await prisma.mfaChallenge.create({
    data: {
      tokenHash: digest(raw),
      userId: seller.user.id,
      authVersion: 0,
      expiresAt: new Date(Date.now() + 600000),
    },
  });
  expect(
    (
      await send(null, 'post', '/admin/auth/mfa/enroll', {
        challengeToken: raw,
      })
    ).status,
  ).toBe(401);
});
it('recovers seller password with a single-use token and revokes sessions', async () => {
  const seller = await login();
  expect(
    (
      await send(null, 'post', '/seller/auth/forgot-password', {
        email: seller.user.email,
      })
    ).status,
  ).toBe(202);
  const mail = await prisma.mailJob.findFirstOrThrow();
  const payload = JSON.parse(unseal(mail.payload, `mail:${mail.id}`));
  const raw = /token=([a-f0-9]{64})/.exec(payload.text)![1]!;
  const body = {
    token: raw,
    password: 'Replacement-password-456!',
    confirmPassword: 'Replacement-password-456!',
  };
  expect(
    (await send(null, 'post', '/admin/auth/reset-password', body)).status,
  ).toBe(400);
  expect(
    (await send(null, 'post', '/seller/auth/reset-password', body)).status,
  ).toBe(200);
  expect((await send(seller, 'get', '/seller/auth/session')).status).toBe(401);
  expect(
    (await send(null, 'post', '/seller/auth/reset-password', body)).status,
  ).toBe(400);
  expect(
    (
      await send(null, 'post', '/seller/auth/login', {
        email: seller.user.email,
        password: body.password,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await send(null, 'post', '/seller/auth/forgot-password', {
        email: 'absent@example.test',
      })
    ).status,
  ).toBe(202);
});
it('takes seller content through upload, draft, submission, approval, stock update, edit, rejection and unpublication', async () => {
  const seller = await login(),
    ops = await login('OPERATIONS_LEAD');
  const upload = await send(seller, 'post', '/seller/images')
    .set('Content-Type', 'image/png')
    .send(png);
  expect(upload.status).toBe(201);
  imageId = upload.body.data.id;
  expect((await send(null, 'get', `/media/${imageId}`)).status).toBe(404);
  expect(
    (await send(seller, 'get', `/seller/images/${imageId}`)).headers[
      'content-type'
    ],
  ).toContain('image/webp');
  expect(
    (await send(ops, 'get', `/admin/product-images/${imageId}`)).status,
  ).toBe(200);
  const created = await send(seller, 'post', '/seller/products', {
    ...fields(),
    stock: 10,
  });
  expect(created.status).toBe(201);
  let p = created.body.data;
  expect(p).toMatchObject({
    published: false,
    reviewStatus: 'draft',
    price: 100000,
    consumerPrice: 110000,
    version: 1,
  });
  expect((await send(null, 'get', `/products/${p.id}`)).status).toBe(404);
  expect((await send(seller, 'get', path(p.id))).body.data).toEqual(p);
  expect(
    (await send(seller, 'get', '/seller/products?status=draft')).body.data
      .items,
  ).toHaveLength(1);
  p = (
    await send(seller, 'post', path(p.id) + '/submit', {
      expectedVersion: p.version,
    })
  ).body.data;
  expect(p.reviewStatus).toBe('pending');
  expect(
    (await send(ops, 'get', '/admin/products?status=pending')).body.data.items,
  ).toHaveLength(1);
  expect((await send(ops, 'get', `/admin/products/${p.id}`)).body.data).toEqual(
    p,
  );
  p = (
    await send(ops, 'post', `/admin/products/${p.id}/review`, {
      expectedVersion: p.version,
      decision: 'approve',
      note: 'Approved listing.',
    })
  ).body.data;
  expect(p.published).toBe(true);
  expect((await send(null, 'get', `/products/${p.id}`)).body.data.price).toBe(
    110000,
  );
  expect((await send(null, 'get', `/media/${imageId}`)).status).toBe(200);
  p = (
    await send(seller, 'patch', path(p.id) + '/stock', {
      expectedVersion: p.version,
      stock: 8,
    })
  ).body.data;
  expect(p).toMatchObject({ published: true, stock: 8 });
  p = (
    await send(seller, 'put', path(p.id), {
      ...fields(),
      price: 90000,
      expectedVersion: p.version,
    })
  ).body.data;
  expect(p).toMatchObject({
    published: false,
    reviewStatus: 'draft',
    stock: 8,
  });
  expect((await send(null, 'get', `/media/${imageId}`)).status).toBe(404);
  p = (
    await send(seller, 'post', path(p.id) + '/submit', {
      expectedVersion: p.version,
    })
  ).body.data;
  p = (
    await send(ops, 'post', `/admin/products/${p.id}/review`, {
      expectedVersion: p.version,
      decision: 'reject',
      note: 'Improve description.',
    })
  ).body.data;
  expect(p.reviewStatus).toBe('rejected');
  p = (
    await send(seller, 'post', path(p.id) + '/submit', {
      expectedVersion: p.version,
    })
  ).body.data;
  p = (
    await send(ops, 'post', `/admin/products/${p.id}/review`, {
      expectedVersion: p.version,
      decision: 'approve',
      note: 'Reviewed.',
    })
  ).body.data;
  p = (
    await send(ops, 'post', `/admin/products/${p.id}/review`, {
      expectedVersion: p.version,
      decision: 'unpublish',
      note: 'Withdrawn by operations.',
    })
  ).body.data;
  expect(p).toMatchObject({ published: false, reviewStatus: 'draft' });
});
it('enforces seller ownership on all product and image operations', async () => {
  const other = await login('SELLER', second),
    p = await draft();
  const cases: [Method, string, object?][] = [
    ['get', path(p.id)],
    ['put', path(p.id), { ...fields(), expectedVersion: 1 }],
    ['patch', path(p.id) + '/stock', { expectedVersion: 1, stock: 5 }],
    ['post', path(p.id) + '/submit', { expectedVersion: 1 }],
    ['get', `/seller/images/${imageId}`],
    ['delete', `/seller/images/${imageId}`],
  ];
  for (const [method, url, body] of cases)
    expect((await send(other, method, url, body)).status).toBe(404);
  expect(
    (await send(other, 'get', '/seller/products')).body.data.items,
  ).toEqual([]);
  expect(
    (await send(other, 'post', '/seller/products', { ...fields(), stock: 1 }))
      .body.code,
  ).toBe('INVALID_IMAGES');
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).version,
  ).toBe(1);
});
it('rejects unsafe money, forged ownership/publication, invalid categories, duplicate or foreign images', async () => {
  const seller = await login();
  for (const body of [
    { ...fields(), price: -1 },
    { ...fields(), price: 1.5 },
    { ...fields(), price: 100, originalPrice: 99 },
    { ...fields(), sellerId: second },
    { ...fields(), published: true },
    { ...fields(), reviewStatus: 'approved' },
    { ...fields(), imageIds: [imageId, imageId] },
    { ...fields(), imageIds: [] },
    { ...fields(), categoryId: randomUUID() },
    { ...fields(), imageIds: [randomUUID()] },
    {
      ...fields(),
      price: Number.MAX_SAFE_INTEGER,
      originalPrice: Number.MAX_SAFE_INTEGER,
    },
  ])
    expect(
      (await send(seller, 'post', '/seller/products', { ...body, stock: 1 }))
        .status,
    ).toBe(400);
  await prisma.category.update({
    where: { id: categoryId },
    data: { active: false },
  });
  expect(
    (await send(seller, 'post', '/seller/products', { ...fields(), stock: 1 }))
      .body.code,
  ).toBe('INVALID_CATEGORY');
  expect(await prisma.product.count()).toBe(0);
});
it('rejects stale stock/content/review changes and serializes simultaneous edits', async () => {
  const seller = await login(),
    ops = await login('SUPER_ADMIN');
  const p = await draft();
  const results = await Promise.all([
    send(seller, 'patch', path(p.id) + '/stock', {
      expectedVersion: 1,
      stock: 5,
    }),
    send(seller, 'patch', path(p.id) + '/stock', {
      expectedVersion: 1,
      stock: 6,
    }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(
    (await send(seller, 'put', path(p.id), { ...fields(), expectedVersion: 1 }))
      .body.code,
  ).toBe('PRODUCT_CHANGED');
  expect(
    (await send(seller, 'post', path(p.id) + '/submit', { expectedVersion: 1 }))
      .status,
  ).toBe(409);
  expect(
    (
      await send(ops, 'post', `/admin/products/${p.id}/review`, {
        expectedVersion: 2,
        decision: 'approve',
        note: 'Review',
      })
    ).body.code,
  ).toBe('INVALID_REVIEW_STATE');
  const pendingProduct = await pending();
  await products.edit(pendingProduct.id, first, {
    ...fields(),
    expectedVersion: pendingProduct.version,
  });
  expect(
    (
      await send(ops, 'post', `/admin/products/${pendingProduct.id}/review`, {
        expectedVersion: pendingProduct.version,
        decision: 'approve',
        note: 'Review',
      })
    ).body.code,
  ).toBe('PRODUCT_CHANGED');
});
it('reassignment withdraws publication and requires new seller images before reapproval', async () => {
  const p = await pending(),
    ops = await login('SUPER_ADMIN');
  await products.review(p.id, ops.user.id, {
    expectedVersion: p.version,
    decision: 'approve',
    note: 'Approved',
  });
  const assigned = await send(
    ops,
    'patch',
    `/admin/delivery/products/${p.id}/seller`,
    { sellerId: second },
  );
  expect(assigned.status).toBe(200);
  const stored = await prisma.product.findUniqueOrThrow({
    where: { id: p.id },
  });
  expect(stored).toMatchObject({
    published: false,
    reviewStatus: 'draft',
    sellerId: second,
    version: 4,
  });
  await expect(
    products.submit(p.id, second, stored.version),
  ).rejects.toMatchObject({ code: 'INVALID_IMAGES' });
});
it('validates and re-encodes images, enforces quota, and deletes only unused uploads', async () => {
  const seller = await login();
  for (const [type, bytes] of [
    ['image/png', Buffer.from('not an image')],
    ['image/jpeg', png],
    ['image/svg+xml', Buffer.from('<svg/>')],
  ] as const)
    expect(
      (
        await send(seller, 'post', '/seller/images')
          .set('Content-Type', type)
          .send(bytes)
      ).status,
    ).toBe(400);
  expect(
    (
      await send(seller, 'post', '/seller/images')
        .set('Content-Type', 'image/png')
        .send(Buffer.alloc(5 * 1024 * 1024 + 1))
    ).status,
  ).toBe(413);
  const p = await draft();
  expect(
    (await send(seller, 'delete', `/seller/images/${imageId}`)).body.code,
  ).toBe('IMAGE_IN_USE');
  const unused = await images.upload(first, png, 'image/png');
  expect(
    (await send(seller, 'delete', `/seller/images/${unused.id}`)).status,
  ).toBe(200);
  expect(
    (await send(seller, 'get', `/seller/images/${unused.id}`)).status,
  ).toBe(404);
  await prisma.sellerImage.createMany({
    data: Array.from({ length: 99 }, () => ({
      id: randomUUID(),
      sellerId: first,
      bytes: new Uint8Array(png),
      width: 16,
      height: 16,
    })),
  });
  expect(
    (
      await send(seller, 'post', '/seller/images')
        .set('Content-Type', 'image/png')
        .send(png)
    ).body.code,
  ).toBe('IMAGE_LIMIT');
  expect((await products.read(p.id)).images).toHaveLength(1);
});
it('manages categories and seller suspension with permanent session revocation', async () => {
  const ops = await login('OPERATIONS_LEAD'),
    seller = await login();
  const body = {
    name: 'Household',
    image: 'https://example.test/household.webp',
    active: true,
  };
  const created = await send(ops, 'post', '/admin/categories', body);
  expect(created.status).toBe(201);
  expect((await send(ops, 'get', '/admin/categories')).body.data).toHaveLength(
    2,
  );
  expect(
    (
      await send(ops, 'put', `/admin/categories/${created.body.data.id}`, {
        ...body,
        active: false,
      })
    ).body.data.active,
  ).toBe(false);
  expect(
    (await send(ops, 'put', `/admin/categories/${randomUUID()}`, body)).status,
  ).toBe(404);
  const all = await send(ops, 'get', '/admin/sellers');
  expect(all.body.data).toHaveLength(2);
  const business = all.body.data.find((s: { id: string }) => s.id === first);
  const { name, pickupAddress, city, state, instructions } = business;
  const sellerBody = {
    name,
    pickupAddress,
    city,
    state,
    instructions,
    active: false,
  };
  expect(
    (await send(ops, 'put', `/admin/sellers/${first}`, sellerBody)).status,
  ).toBe(200);
  expect((await send(seller, 'get', '/seller/products')).status).toBe(401);
  expect(
    (
      await send(null, 'post', '/seller/auth/login', {
        email: seller.user.email,
        password,
      })
    ).status,
  ).toBe(401);
  expect(
    (
      await send(ops, 'put', `/admin/sellers/${first}`, {
        ...sellerBody,
        active: true,
      })
    ).status,
  ).toBe(200);
  expect((await send(seller, 'get', '/seller/products')).status).toBe(401);
  expect(
    (await send(ops, 'put', `/admin/sellers/${randomUUID()}`, sellerBody))
      .status,
  ).toBe(404);
});
it('rolls back partially written product content and sanitizes the failure', async () => {
  const seller = await login(),
    p = await draft();
  const original = repository.transaction;
  vi.spyOn(repository, 'transaction').mockImplementationOnce((work) =>
    original(async (tx) => {
      vi.spyOn(tx.productImage, 'createMany').mockImplementationOnce(() => {
        throw new Error('private database details');
      });
      return work(tx);
    }),
  );
  const result = await send(seller, 'put', path(p.id), {
    ...fields(),
    name: 'Changed',
    expectedVersion: 1,
  });
  expect(result.status).toBe(500);
  expect(JSON.stringify(result.body)).not.toContain('private');
  expect(await products.read(p.id)).toEqual(p);
});
type Endpoint = {
  method: Method;
  url: string;
  body?: () => object;
  fail: () => void;
  public?: boolean;
  binary?: boolean;
};
const error = new Error('private credentials must never escape');
const endpoints: Endpoint[] = [
  {
    method: 'post',
    url: '/seller/auth/accept-invitation',
    public: true,
    body: () => ({
      token: 'a'.repeat(64),
      password,
      confirmPassword: password,
    }),
    fail: () => {
      vi.spyOn(auth, 'accept').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'post',
    url: '/seller/auth/login',
    public: true,
    body: () => ({ email: 'seller@example.test', password }),
    fail: () => {
      vi.spyOn(auth, 'login').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'post',
    url: '/seller/auth/forgot-password',
    public: true,
    body: () => ({ email: 'seller@example.test' }),
    fail: () => {
      vi.spyOn(authService, 'forgotPassword').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'post',
    url: '/seller/auth/reset-password',
    public: true,
    body: () => ({
      token: 'a'.repeat(64),
      password,
      confirmPassword: password,
    }),
    fail: () => {
      vi.spyOn(authService, 'resetPassword').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'get',
    url: '/seller/auth/session',
    fail: () => {
      vi.spyOn(prisma.session, 'findUnique').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'post',
    url: '/seller/auth/logout',
    fail: () => {
      vi.spyOn(auth, 'revoke').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'get',
    url: '/seller/products',
    fail: () => {
      vi.spyOn(products, 'list').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'post',
    url: '/seller/products',
    body: () => ({ ...fields(), stock: 1 }),
    fail: () => {
      vi.spyOn(products, 'create').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'get',
    url: '/seller/products/ID',
    fail: () => {
      vi.spyOn(products, 'read').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'put',
    url: '/seller/products/ID',
    body: () => ({ ...fields(), expectedVersion: 1 }),
    fail: () => {
      vi.spyOn(products, 'edit').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'patch',
    url: '/seller/products/ID/stock',
    body: () => ({ stock: 1, expectedVersion: 1 }),
    fail: () => {
      vi.spyOn(products, 'stock').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'post',
    url: '/seller/products/ID/submit',
    body: () => ({ expectedVersion: 1 }),
    fail: () => {
      vi.spyOn(products, 'submit').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'post',
    url: '/seller/images',
    binary: true,
    fail: () => {
      vi.spyOn(images, 'upload').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'get',
    url: '/seller/images/ID',
    fail: () => {
      vi.spyOn(images, 'read').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'delete',
    url: '/seller/images/ID',
    fail: () => {
      vi.spyOn(images, 'remove').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'get',
    url: '/media/ID',
    public: true,
    fail: () => {
      vi.spyOn(images, 'read').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'post',
    url: '/admin/seller-invitations',
    body: () => ({
      sellerId: first,
      email: 'new@example.test',
      fullName: 'New Seller',
    }),
    fail: () => {
      vi.spyOn(auth, 'invite').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'get',
    url: '/admin/sellers',
    fail: () => {
      vi.spyOn(management, 'sellers').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'put',
    url: '/admin/sellers/ID',
    body: () => ({
      name: 'MBZ Mall',
      pickupAddress: 'Lagos address',
      city: 'Ikeja',
      state: 'Lagos',
      instructions: '',
      active: true,
    }),
    fail: () => {
      vi.spyOn(management, 'updateSeller').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'get',
    url: '/admin/categories',
    fail: () => {
      vi.spyOn(management, 'categories').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'post',
    url: '/admin/categories',
    body: () => ({
      name: 'Household',
      image: 'https://example.test/image.png',
      active: true,
    }),
    fail: () => {
      vi.spyOn(management, 'createCategory').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'put',
    url: '/admin/categories/ID',
    body: () => ({
      name: 'Household',
      image: 'https://example.test/image.png',
      active: true,
    }),
    fail: () => {
      vi.spyOn(management, 'updateCategory').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'get',
    url: '/admin/products',
    fail: () => {
      vi.spyOn(products, 'list').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'get',
    url: '/admin/products/ID',
    fail: () => {
      vi.spyOn(products, 'read').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'post',
    url: '/admin/products/ID/review',
    body: () => ({ expectedVersion: 1, decision: 'approve', note: 'Approved' }),
    fail: () => {
      vi.spyOn(products, 'review').mockRejectedValueOnce(error);
    },
  },
  {
    method: 'get',
    url: '/admin/product-images/ID',
    fail: () => {
      vi.spyOn(images, 'read').mockRejectedValueOnce(error);
    },
  },
];
it.each(endpoints)(
  'validates input, authentication, roles and write headers: $method $url',
  async (e) => {
    const url = e.url.replace('ID', randomUUID());
    const admin = e.url.startsWith('/admin/');
    const actor = await login(admin ? 'SUPER_ADMIN' : 'SELLER');
    if (!e.public)
      expect((await send(null, e.method, url, e.body?.())).status).toBe(401);
    expect(
      (
        await send(actor, e.method, url + '?unexpected=true', {
          unexpected: true,
        })
      ).status,
    ).toBe(400);
    if (e.url.includes('ID'))
      expect(
        (
          await send(
            actor,
            e.method,
            e.url.replace('ID', 'not-a-uuid'),
            e.body?.(),
          )
        ).status,
      ).toBe(400);
    if (e.method !== 'get') {
      expect(
        (await send(actor, e.method, url, e.body?.()).unset('X-CADNA-Client'))
          .status,
      ).toBe(403);
      if (!e.public)
        expect(
          (await send(actor, e.method, url, e.body?.()).unset('X-CSRF-Token'))
            .status,
        ).toBe(403);
    }
    if (admin) {
      const noMfa = await login('SUPER_ADMIN', first, false);
      expect((await send(noMfa, e.method, url, e.body?.())).status).toBe(403);
      const seller = await login();
      expect(
        (
          await send(
            { ...seller, cookie: `cadna_admin=${seller.raw}` },
            e.method,
            url,
            e.body?.(),
          )
        ).status,
      ).toBe(403);
      if (e.method !== 'get') {
        const care = await login('CUSTOMER_CARE');
        expect((await send(care, e.method, url, e.body?.())).status).toBe(403);
      }
    }
  },
);
it.each(endpoints)('sanitizes failures: $method $url', async (e) => {
  const actor = await login(
    e.url.startsWith('/admin/') ? 'SUPER_ADMIN' : 'SELLER',
  );
  e.fail();
  const req = send(
    actor,
    e.method,
    e.url.replace('ID', randomUUID()),
    e.body?.(),
  );
  if (e.binary) req.set('Content-Type', 'image/png').send(png);
  const result = await req;
  expect(result.status).toBe(500);
  expect(result.body).toMatchObject({
    success: false,
    code: 'INTERNAL_ERROR',
    fieldErrors: {},
  });
  expect(JSON.stringify(result.body)).not.toContain('private');
});
it('documents all seller and moderation operations with separate cookie security', async () => {
  const doc = (
    await request(createApp({ mode: 'development' })).get(
      '/api/docs/openapi.json',
    )
  ).body;
  for (const e of endpoints) {
    const operation =
      doc.paths['/api/v1' + e.url.replace('ID', '{id}')][e.method];
    expect(operation).toBeDefined();
    expect(operation.security).toEqual(
      e.public
        ? []
        : [
            e.url.startsWith('/admin/')
              ? { adminSession: [] }
              : { sellerSession: [] },
          ],
    );
  }
  expect(doc.components.securitySchemes.sellerSession.name).toBe(
    'cadna_seller',
  );
});

it('rejects a stale stock update after a real checkout and keeps historical pricing', async () => {
  const seller = await login(),
    customer = await login('CUSTOMER'),
    ops = await login('SUPER_ADMIN');
  const p = await pending();
  const approved = await products.review(p.id, ops.user.id, {
    expectedVersion: p.version,
    decision: 'approve',
    note: 'Approved',
  });
  const body = await checkoutQuote(customer.user.id, {
    customer: {
      fullName: 'Test Buyer',
      email: customer.user.email,
      phone: '+2348012345678',
      address: '12 Market Road',
      city: 'Ikeja',
      state: 'Lagos',
    },
    items: [{ productId: p.id, quantity: 2 }],
  });
  const result = await send(customer, 'post', '/orders', body).set(
    'Idempotency-Key',
    randomUUID(),
  );
  expect(result.status).toBe(201);
  expect(
    (
      await send(seller, 'patch', path(p.id) + '/stock', {
        expectedVersion: approved.version,
        stock: 20,
      })
    ).body.code,
  ).toBe('PRODUCT_CHANGED');
  const current = await products.read(p.id);
  expect(current).toMatchObject({ stock: 8, version: approved.version + 1 });
  await products.edit(p.id, first, {
    ...fields(),
    price: 90000,
    expectedVersion: current.version,
  });
  const saved = await prisma.orderItem.findFirstOrThrow({
    where: { orderId: result.body.data.id },
  });
  expect(saved).toMatchObject({
    unitPrice: 110000n,
    commission: 20000n,
    sellerAmount: 200000n,
  });
});
it('rejects colliding specification names without leaving a partial draft', async () => {
  const seller = await login();
  const response = await send(seller, 'post', '/seller/products', {
    ...fields(),
    stock: 1,
    specifications: { Weight: '5kg', weight: '6kg' },
  });
  expect(response.status).toBe(400);
  expect(response.body.code).toBe('INVALID_SPECIFICATIONS');
  expect(await prisma.product.count()).toBe(0);
});
it('strips image metadata, rejects oversized dimensions and unsupported content encoding', async () => {
  const seller = await login();
  const jpeg = await sharp(png).withMetadata().jpeg().toBuffer();
  const response = await send(seller, 'post', '/seller/images')
    .set('Content-Type', 'image/jpeg')
    .send(jpeg);
  expect(response.status).toBe(201);
  const stored = await images.read(response.body.data.id, { sellerId: first });
  const meta = await sharp(stored).metadata();
  expect(meta.format).toBe('webp');
  expect(meta.exif).toBeUndefined();
  expect(meta.icc).toBeUndefined();
  const large = await sharp({
    create: { width: 4001, height: 4001, channels: 3, background: '#000000' },
  })
    .png()
    .toBuffer();
  expect(
    (
      await send(seller, 'post', '/seller/images')
        .set('Content-Type', 'image/png')
        .send(large)
    ).body.code,
  ).toBe('INVALID_IMAGE');
  expect(
    (
      await send(seller, 'post', '/seller/images')
        .set('Content-Type', 'image/png')
        .set('Content-Encoding', 'gzip')
        .send(png)
    ).status,
  ).toBe(400);
});
it('hides public images for inactive categories and sellers', async () => {
  const p = await pending(),
    ops = await login('SUPER_ADMIN');
  await products.review(p.id, ops.user.id, {
    expectedVersion: p.version,
    decision: 'approve',
    note: 'Approved',
  });
  await prisma.category.update({
    where: { id: categoryId },
    data: { active: false },
  });
  expect((await send(null, 'get', `/media/${imageId}`)).status).toBe(404);
  await prisma.category.update({
    where: { id: categoryId },
    data: { active: true },
  });
  await prisma.seller.update({ where: { id: first }, data: { active: false } });
  expect((await send(null, 'get', `/media/${imageId}`)).status).toBe(404);
});

it('allows public images to be embedded by the storefront and keeps same-seller assignment idempotent', async () => {
  const p = await pending(),
    ops = await login('SUPER_ADMIN');
  const approved = await products.review(p.id, ops.user.id, {
    expectedVersion: p.version,
    decision: 'approve',
    note: 'Approved',
  });
  const publicImage = await send(null, 'get', `/media/${imageId}`);
  expect(publicImage.status).toBe(200);
  expect(publicImage.headers['cross-origin-resource-policy']).toBe(
    'cross-origin',
  );
  expect(publicImage.headers['cache-control']).toBe('no-store');
  expect(
    (
      await send(ops, 'patch', `/admin/delivery/products/${p.id}/seller`, {
        sellerId: first,
      })
    ).status,
  ).toBe(200);
  expect(await products.read(p.id)).toEqual(approved);
});

it('returns validation errors for malformed and non-HTTPS category image URLs', async () => {
  const ops = await login('SUPER_ADMIN');
  for (const image of [
    'not-a-url',
    'http://example.test/image.png',
    'javascript:alert(1)',
  ]) {
    const result = await send(ops, 'post', '/admin/categories', {
      name: 'Category',
      image,
      active: true,
    });
    expect(result.status).toBe(400);
    expect(result.body.code).toBe('VALIDATION_ERROR');
  }
});
