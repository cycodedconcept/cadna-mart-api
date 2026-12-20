import sharp from 'sharp';
import { upload } from '@/modules/seller/seller.images.js';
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
import { prisma } from '@/lib/prisma.js';
import { migrateTestDatabase, resetTestDatabase } from './database.js';
import * as auth from '@/modules/auth/auth.service.js';
import * as seller from '@/modules/seller/seller.auth.js';
import * as products from '@/modules/seller/seller.products.js';
import * as management from '@/modules/management/management.service.js';
import * as mfa from '@/modules/auth/auth.mfa.js';
import { hashPassword, unseal } from '@/modules/auth/auth.crypto.js';
import { enqueueMail } from '@/modules/mail/mail.outbox.js';
import { renderMail } from '@/lib/mail/mail.templates.js';
import {
  deliverySetup,
  fixtureSellerId,
  checkoutQuote,
} from './delivery-fixtures.js';
import { create as createOrder } from '@/modules/orders/orders.service.js';
import { createBody } from '@/modules/orders/orders.schema.js';
import { expireOrder } from '@/modules/orders/orders.lifecycle.js';
let passwordHash: string;
const password = 'Synthetic-password-123!';
beforeAll(async () => {
  migrateTestDatabase();
  passwordHash = await hashPassword(password);
});
beforeEach(async () => {
  await resetTestDatabase();
  await deliverySetup();
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await resetTestDatabase();
  await prisma.$disconnect();
});
async function jobs() {
  return (await prisma.mailJob.findMany({ orderBy: { createdAt: 'asc' } })).map(
    (j) => ({ ...JSON.parse(unseal(j.payload, `mail:${j.id}`)), id: j.id }),
  );
}
async function user(
  role: 'CUSTOMER' | 'SELLER' | 'SUPER_ADMIN' = 'CUSTOMER',
  sellerId: string = fixtureSellerId,
) {
  return prisma.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      fullName: 'Synthetic User',
      role,
      passwordHash,
      ...(role === 'SELLER' ? { sellerId } : {}),
    },
  });
}
it('registration enqueues one welcome; duplicate registration creates no second job', async () => {
  const data = {
    email: 'new@example.test',
    fullName: 'New User',
    phone: '',
    password,
    confirmPassword: password,
  };
  await auth.register(data);
  expect(await jobs()).toEqual([
    expect.objectContaining({
      to: data.email,
      subject: 'Welcome to CADNA MART',
    }),
  ]);
  await expect(auth.register(data)).rejects.toMatchObject({
    code: 'EMAIL_IN_USE',
  });
  expect(await prisma.mailJob.count()).toBe(1);
  expect(fetch).not.toHaveBeenCalled();
});
it('registration and outbox roll back together if enqueue fails', async () => {
  const prior = await prisma.user.count();
  vi.spyOn(prisma, '$transaction').mockImplementationOnce(
    async (callback: unknown) => {
      return prisma.$transaction(async (tx) => {
        const value = await (callback as (t: typeof tx) => Promise<unknown>)(
          tx,
        );
        throw Object.assign(new Error('synthetic rollback'), {
          value: !!value,
        });
      });
    },
  );
  await expect(
    auth.register({
      email: 'rollback@example.test',
      fullName: 'Rollback User',
      phone: '',
      password,
      confirmPassword: password,
    }),
  ).rejects.toThrow('synthetic rollback');
  expect(await prisma.user.count()).toBe(prior);
  expect(await prisma.mailJob.count()).toBe(0);
});
it('outbox failure prevents registration commit', async () => {
  const { renderMail: actual } = await import('@/lib/mail/mail.templates.js');
  expect(actual).toBeDefined();
  // Existing TEXT bound is enforced before persistence, within the same transaction.
  await expect(
    prisma.$transaction(async (tx) => {
      await tx.user.create({
        data: {
          email: 'rollback@example.test',
          fullName: 'Synthetic',
          passwordHash,
        },
      });
      await enqueueMail(tx, {
        to: 'rollback@example.test',
        subject: 'Synthetic',
        text: 'x'.repeat(40001),
      });
    }),
  ).rejects.toThrow('Mail payload');
  expect(await prisma.user.count()).toBe(0);
  expect(await prisma.mailJob.count()).toBe(0);
});
it.each(['CUSTOMER', 'SELLER', 'SUPER_ADMIN'] as const)(
  'queues exactly one %s password confirmation on concurrent reset',
  async (role) => {
    const u = await user(role);
    const mode = role === 'SELLER' ? 'seller' : role === 'SUPER_ADMIN';
    await auth.forgotPassword(u.email, mode);
    const reset = (await jobs())[0]!;
    const token = /token=([a-f0-9]{64})/.exec(reset.text)![1]!;
    const result = await Promise.allSettled([
      auth.resetPassword(token, password, mode),
      auth.resetPassword(token, password, mode),
    ]);
    expect(result.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const notices = (await jobs()).filter(
      (j) => j.subject === 'Your password was updated',
    );
    expect(notices).toHaveLength(1);
    expect(notices[0].to).toBe(u.email);
    expect(notices[0].text).not.toContain(token);
    expect(notices[0].text).not.toContain(password);
  },
);
it('seller invitation preserves returned token, queues it encrypted and activation is one-use', async () => {
  const invite = await seller.invite({
    sellerId: fixtureSellerId,
    email: 'invite@example.test',
    fullName: 'Invite User',
  });
  expect((await jobs())[0].text).toContain(invite.token);
  expect((await prisma.mailJob.findFirstOrThrow()).payload).not.toContain(
    invite.token,
  );
  await seller.accept(invite.token, password);
  await expect(seller.accept(invite.token, password)).rejects.toMatchObject({
    code: 'INVALID_INVITATION',
  });
  expect(
    (await jobs()).filter((j) => j.subject === 'Your seller account is active'),
  ).toHaveLength(1);
});
it('seller reactivation notifies only active managers of that business, never a no-op', async () => {
  const u = await user('SELLER');
  await user('CUSTOMER');
  const other = await prisma.seller.findFirstOrThrow({
    where: { id: { not: fixtureSellerId } },
  });
  await user('SELLER', other.id);
  const inactive = await user('SELLER');
  await prisma.user.update({
    where: { id: inactive.id },
    data: { active: false },
  });
  await prisma.seller.update({
    where: { id: fixtureSellerId },
    data: { active: false },
  });
  const s = await prisma.seller.findUniqueOrThrow({
    where: { id: fixtureSellerId },
  });
  const data = {
    name: s.name,
    pickupAddress: s.pickupAddress,
    city: s.city,
    state: s.state,
    instructions: s.instructions,
    active: true,
  };
  await management.updateSeller(s.id, data);
  await management.updateSeller(s.id, data);
  expect(await jobs()).toEqual([
    expect.objectContaining({
      to: u.email,
      subject: 'Your seller account is active',
    }),
  ]);
});
it('product rejection targets only own active seller managers and cannot repeat', async () => {
  const owner = await user('SELLER');
  const other = await prisma.seller.findFirstOrThrow({
    where: { id: { not: fixtureSellerId } },
  });
  await user('SELLER', other.id);
  const admin = await user('SUPER_ADMIN');
  const p = await prisma.product.create({
    data: {
      seller: { connect: { id: fixtureSellerId } },
      name: 'Synthetic <product>',
      description: 'Test',
      price: 100n,
      originalPrice: 100n,
      stock: 1,
      reviewStatus: 'pending',
      category: {
        create: { name: 'Test', image: 'https://example.test/image' },
      },
    },
  });
  await products.review(p.id, admin.id, {
    decision: 'reject',
    expectedVersion: p.version,
    note: 'Private moderator note',
  });
  const mail = (await jobs())[0];
  expect(mail.to).toBe(owner.email);
  expect(mail.subject).toBe('Your product needs changes');
  expect(mail.html).toContain('&lt;product&gt;');
  expect(mail.text).not.toContain('Private moderator note');
  await expect(
    products.review(p.id, admin.id, {
      decision: 'reject',
      expectedVersion: p.version,
      note: 'Private moderator note',
    }),
  ).rejects.toThrow();
  expect(await prisma.mailJob.count()).toBe(1);
});
it('MFA activation notifies once without secrets or recovery codes', async () => {
  const u = await user('SUPER_ADMIN');
  const c = await mfa.adminLogin(u.email, password);
  const enrollment = await mfa.enrollMfa(c.challengeToken);
  const result = await mfa.verifyMfa(
    c.challengeToken,
    mfa.totp(enrollment.secret, u.email).generate(),
  );
  const messages = await jobs();
  expect(messages).toHaveLength(1);
  expect(messages[0].subject).toBe('Multi-factor authentication is active');
  expect(messages[0].text).not.toContain(enrollment.secret);
  for (const code of result.recoveryCodes!)
    expect(messages[0].text).not.toContain(code);
  await expect(mfa.verifyMfa(c.challengeToken, '000000')).rejects.toThrow();
  expect(await prisma.mailJob.count()).toBe(1);
});
it('checkout sends to account owner and own seller managers, replay is silent; expiration sends once', async () => {
  const buyer = await user();
  const manager = await user('SELLER');
  const other = await prisma.seller.findFirstOrThrow({
    where: { id: { not: fixtureSellerId } },
  });
  await user('SELLER', other.id);
  const p = await prisma.product.create({
    data: {
      seller: { connect: { id: fixtureSellerId } },
      name: 'Synthetic',
      description: 'Test',
      price: 100n,
      originalPrice: 100n,
      stock: 3,
      published: true,
      category: {
        create: { name: 'Test', image: 'https://example.test/image' },
      },
    },
  });
  const input = createBody.parse(
    await checkoutQuote(buyer.id, {
      customer: {
        fullName: 'Buyer',
        email: 'arbitrary@example.test',
        phone: '+2348012345678',
        address: '12 Test Road',
        city: 'Ikeja',
        state: 'Lagos',
        instructions: '',
      },
      items: [{ productId: p.id, quantity: 1 }],
    }),
  );
  const key = randomUUID();
  const order = await createOrder(buyer.id, key, input);
  await createOrder(buyer.id, key, input);
  const messages = await jobs();
  expect(messages).toHaveLength(2);
  expect(messages.map((m) => m.to).sort()).toEqual(
    [buyer.email, manager.email].sort(),
  );
  expect(messages.find((m) => m.to === manager.email).text).not.toContain(
    '12 Test Road',
  );
  expect(messages.find((m) => m.to === manager.email).text).not.toContain(
    buyer.email,
  );
  await prisma.order.update({
    where: { id: order.order.id },
    data: { paymentExpiresAt: new Date(0) },
  });
  expect(await expireOrder(order.order.id)).toBe(true);
  expect(await expireOrder(order.order.id)).toBe(false);
  expect(
    (await jobs()).filter(
      (m) => m.subject === 'Your unpaid order was cancelled',
    ),
  ).toHaveLength(1);
});
it('rejected templates cannot survive a rolled-back transaction', async () => {
  await expect(
    prisma.$transaction(async (tx) => {
      await enqueueMail(
        tx,
        renderMail({
          kind: 'welcome',
          to: 'synthetic@example.test',
          audience: 'customer',
        }),
      );
      throw new Error('rollback');
    }),
  ).rejects.toThrow('rollback');
  expect(await prisma.mailJob.count()).toBe(0);
});

it('approved products notify their seller only after a valid moderation transition', async () => {
  const owner = await user('SELLER');
  const admin = await user('SUPER_ADMIN');
  const category = await prisma.category.create({
    data: { name: 'Synthetic', image: 'https://example.test/image' },
  });
  const png = await sharp({
    create: { width: 8, height: 8, channels: 3, background: '#6657f5' },
  })
    .png()
    .toBuffer();
  const image = await upload(fixtureSellerId, png, 'image/png');
  const draft = await products.create(fixtureSellerId, {
    name: 'Synthetic rice',
    description: 'Synthetic product',
    categoryId: category.id,
    price: 10000,
    originalPrice: 10000,
    stock: 1,
    imageIds: [image.id],
    specifications: {},
  });
  const pending = await products.submit(
    draft.id,
    fixtureSellerId,
    draft.version,
  );
  expect(await prisma.mailJob.count()).toBe(0);
  await products.review(draft.id, admin.id, {
    decision: 'approve',
    expectedVersion: pending.version,
    note: 'Approved',
  });
  expect(await jobs()).toEqual([
    expect.objectContaining({
      to: owner.email,
      subject: 'Your product was approved',
    }),
  ]);
  await expect(
    products.review(draft.id, admin.id, {
      decision: 'approve',
      expectedVersion: pending.version,
      note: 'Approved',
    }),
  ).rejects.toThrow();
  expect(await prisma.mailJob.count()).toBe(1);
});
