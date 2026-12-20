import {
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import { prisma } from '@/lib/prisma.js';
import { env } from '@/config/env.js';
import { forgotPassword } from '@/modules/auth/auth.service.js';
import { processMailBatch } from '@/modules/auth/auth.mail.js';
import { hashPassword, unseal } from '@/modules/auth/auth.crypto.js';
import { migrateTestDatabase, resetTestDatabase } from './database.js';
let passwordHash: string;
beforeAll(async () => {
  migrateTestDatabase();
  passwordHash = await hashPassword('Synthetic-password-123!');
});
beforeEach(async () => {
  await resetTestDatabase();
  env.MAIL_TRANSPORT = 'resend';
});
afterEach(() => {
  env.MAIL_TRANSPORT = 'file';
  vi.clearAllMocks();
});
afterAll(async () => {
  await resetTestDatabase();
  await prisma.$disconnect();
});
it.each(['CUSTOMER', 'SUPER_ADMIN', 'SELLER'] as const)(
  'preserves encrypted %s recovery and delivers through mocked HTTPS',
  async (role) => {
    await prisma.user.create({
      data: {
        role,
        email: 'recovery@example.test',
        fullName: 'Synthetic User',
        passwordHash,
      },
    });
    await forgotPassword(
      'recovery@example.test',
      role === 'SELLER' ? 'seller' : role === 'SUPER_ADMIN',
    );
    const job = await prisma.mailJob.findFirstOrThrow();
    expect(job.payload).not.toContain('recovery@example.test');
    expect(job.payload).not.toContain('token=');
    const payload = JSON.parse(unseal(job.payload, `mail:${job.id}`));
    const root =
      role === 'SELLER'
        ? env.SELLER_APP_URL
        : role === 'SUPER_ADMIN'
          ? env.ADMIN_APP_URL
          : env.APP_URL;
    expect(payload.text).toContain(
      new URL('/reset-password', root).toString() + '#token=',
    );
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({ id: 'e494e9ad-8b75-48bd-bc55-008048e78e28' }),
      ),
    );
    await processMailBatch();
    expect(fetch).toHaveBeenCalledTimes(1);
    const request = vi.mocked(fetch).mock.calls[0]![1]!;
    expect(JSON.parse(request.body as string)).toEqual({
      from: env.MAIL_FROM,
      ...payload,
    });
    expect(request.headers).toMatchObject({
      'Idempotency-Key': `cadna-mail/${job.id}`,
    });
    expect(
      await prisma.mailJob.count({ where: { state: 'provider_accepted' } }),
    ).toBe(1);
    expect((await prisma.mailJob.findFirstOrThrow()).providerMessageId).toBe(
      'e494e9ad-8b75-48bd-bc55-008048e78e28',
    );
    expect(await prisma.passwordReset.count()).toBe(1);
  },
);
