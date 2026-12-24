import {
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  it,
  expect,
  vi,
} from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma.js';
import { env } from '@/config/env.js';
import { enqueueMail } from '@/modules/mail/mail.outbox.js';
import { executeSelectedJob } from '@/modules/mail/mail.selected.js';
import { processMailBatch } from '@/modules/mail/mail.worker.js';
import * as repository from '@/modules/mail/mail.repository.js';
import { MailDeliveryError } from '@/lib/mail/resend.transport.js';
import type { Deliver } from '@/lib/mail/mail.schema.js';
import { migrateTestDatabase, resetTestDatabase } from './database.js';
const original = { ...env };
const release = 'b'.repeat(40);
let now: number;
const clock = async () => new Date(now);
const mail = {
  to: 'owner@example.test',
  subject: 'Welcome',
  text: 'Synthetic only',
};
const receipt = { provider: 'resend' as const, messageId: randomUUID() };
beforeAll(() => migrateTestDatabase());
beforeEach(async () => {
  await resetTestDatabase();
  now = Date.now() + 2000;
  env.MAIL_TRANSPORT = 'resend';
});
afterEach(() => {
  Object.assign(env, original);
  vi.restoreAllMocks();
});
afterAll(async () => {
  await resetTestDatabase();
  await prisma.$disconnect();
});
async function fixture() {
  const id = await prisma.$transaction((tx) =>
    enqueueMail(tx, mail, new Date(now + 3600000), 'welcome'),
  );
  const row = await prisma.mailJob.findUniqueOrThrow({ where: { id } });
  const url = new URL(env.DATABASE_URL);
  return {
    id,
    approval: {
      jobId: id,
      recipient: mail.to,
      category: 'welcome' as const,
      payloadSha256: createHash('sha256').update(row.payload).digest('hex'),
      databaseHost: url.hostname,
      databasePort: url.port || '3306',
      databaseName: url.pathname.slice(1),
      releaseSha: release,
      expiresAt: new Date(now + 600000).toISOString(),
      maximumAttempts: 1 as const,
    },
  };
}
it('sends only selected job, preserving unrelated queue and expired auth data', async () => {
  const a = await fixture();
  await fixture();
  await prisma.authThrottle.create({
    data: { key: 'a'.repeat(64), expiresAt: new Date(0) },
  });
  const others = await prisma.mailJob.findMany({
    where: { id: { not: a.id } },
  });
  const auth = await prisma.authThrottle.findMany();
  const cleanup = vi.spyOn(prisma.session, 'deleteMany');
  const maintenance = vi.spyOn(repository, 'recoverExpiredClaims');
  const send = vi.fn<Deliver>().mockResolvedValue(receipt);
  expect(
    (await executeSelectedJob(a.id, a.approval, release, send, { clock }))
      .accepted,
  ).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  expect(
    await prisma.mailJob.findMany({ where: { id: { not: a.id } } }),
  ).toEqual(others);
  expect(await prisma.authThrottle.findMany()).toEqual(auth);
  expect(cleanup).not.toHaveBeenCalled();
  expect(maintenance).not.toHaveBeenCalled();
  await expect(
    executeSelectedJob(a.id, a.approval, release, send, { clock }),
  ).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});
it.each([
  'ambiguous',
  'provider_accepted',
  'cancelled',
  'permanently_failed',
  'processing',
  'retry_scheduled',
] as const)('rejects state %s', async (state) => {
  const a = await fixture();
  await prisma.mailJob.update({ where: { id: a.id }, data: { state } });
  const send = vi.fn<Deliver>();
  await expect(
    executeSelectedJob(a.id, a.approval, release, send, { clock }),
  ).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});
it.each([
  'missing',
  'legacy',
  'recipient',
  'payload',
  'release',
  'expired',
  'attempted',
  'future',
  'expiredJob',
])('rejects %s without dispatch', async (kind) => {
  const a = await fixture();
  if (kind === 'missing') a.id = a.approval.jobId = randomUUID();
  if (kind === 'legacy')
    await prisma.mailJob.update({
      where: { id: a.id },
      data: { category: 'legacy' },
    });
  if (kind === 'recipient') a.approval.recipient = 'other@example.test';
  if (kind === 'payload') a.approval.payloadSha256 = '0'.repeat(64);
  if (kind === 'release') a.approval.releaseSha = 'c'.repeat(40);
  if (kind === 'expired') a.approval.expiresAt = new Date(0).toISOString();
  if (kind === 'attempted')
    await prisma.mailJob.update({ where: { id: a.id }, data: { attempts: 1 } });
  if (kind === 'future')
    await prisma.mailJob.update({
      where: { id: a.id },
      data: { availableAt: new Date(now + 60000) },
    });
  if (kind === 'expiredJob')
    await prisma.mailJob.update({
      where: { id: a.id },
      data: { expiresAt: new Date(0) },
    });
  const send = vi.fn<Deliver>();
  await expect(
    executeSelectedJob(a.id, a.approval, release, send, { clock }),
  ).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});
it('concurrent selected claims dispatch at most once', async () => {
  const a = await fixture();
  const send = vi.fn<Deliver>().mockResolvedValue(receipt);
  await Promise.allSettled([
    executeSelectedJob(a.id, a.approval, release, send, { clock }),
    executeSelectedJob(a.id, a.approval, release, send, { clock }),
  ]);
  expect(send).toHaveBeenCalledTimes(1);
});
it('normal claim wins safely or is excluded after reservation', async () => {
  const a = await fixture();
  const send = vi.fn<Deliver>().mockResolvedValue(receipt);
  const results = await Promise.allSettled([
    repository.claimJob(a.id, await clock()),
    executeSelectedJob(a.id, a.approval, release, send, { clock }),
  ]);
  const first = results[0];
  if (first.status === 'fulfilled' && first.value)
    expect(send).not.toHaveBeenCalled();
  else expect(send).toHaveBeenCalledTimes(1);
});
it.each([
  new MailDeliveryError('permanent', 'MAIL_PROVIDER_REJECTED'),
  new MailDeliveryError('retryable', 'MAIL_RATE_LIMITED'),
  new MailDeliveryError('ambiguous', 'MAIL_TIMEOUT'),
  new MailDeliveryError('ambiguous', 'MAIL_RESPONSE_INVALID'),
  new Error('synthetic network interruption'),
])('never retries rejection/timeout/ambiguity', async (error) => {
  const a = await fixture();
  const send = vi.fn<Deliver>().mockRejectedValue(error);
  await executeSelectedJob(a.id, a.approval, release, send, { clock });
  now += 100000;
  await processMailBatch(send, { clock });
  await expect(
    executeSelectedJob(a.id, a.approval, release, send, { clock }),
  ).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
  expect(
    (await prisma.mailJob.findUniqueOrThrow({ where: { id: a.id } })).state,
  ).not.toBe('retry_scheduled');
});
it.each(['beforeDispatch', 'afterAcceptance'])(
  'reservation survives simulated crash %s and later normal recovery',
  async (stage) => {
    const a = await fixture();
    const real = repository.fencedUpdate;
    vi.spyOn(repository, 'fencedUpdate').mockImplementation(async (...args) => {
      if (stage === 'beforeDispatch' || args[2].state === 'provider_accepted')
        throw Error('simulated process loss');
      return real(...args);
    });
    const send = vi.fn<Deliver>().mockResolvedValue(receipt);
    await expect(
      executeSelectedJob(a.id, a.approval, release, send, { clock }),
    ).rejects.toThrow();
    vi.restoreAllMocks();
    now += 100000;
    await processMailBatch(send, { clock });
    await expect(
      executeSelectedJob(a.id, a.approval, release, send, { clock }),
    ).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(stage === 'beforeDispatch' ? 0 : 1);
    expect(
      (await prisma.mailJob.findUniqueOrThrow({ where: { id: a.id } }))
        .controlledReservedAt,
    ).not.toBeNull();
  },
);
it('transaction failure rolls back reservation and never dispatches', async () => {
  const a = await fixture();
  vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(
    Error('synthetic commit failure'),
  );
  const send = vi.fn<Deliver>();
  await expect(
    executeSelectedJob(a.id, a.approval, release, send, { clock }),
  ).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  expect(
    (await prisma.mailJob.findUniqueOrThrow({ where: { id: a.id } }))
      .controlledReservedAt,
  ).toBeNull();
});
it('shutdown consumes reservation without sending or retry scheduling', async () => {
  const a = await fixture();
  const send = vi.fn<Deliver>();
  await executeSelectedJob(a.id, a.approval, release, send, {
    clock,
    shouldStop: () => true,
  });
  expect(send).not.toHaveBeenCalled();
  now += 100000;
  await processMailBatch(send, { clock });
  expect(send).not.toHaveBeenCalled();
});
it('real adapter path uses one mocked HTTP request and no implicit retry', async () => {
  const a = await fixture();
  const http = vi.fn().mockResolvedValue(new Response('{}', { status: 503 }));
  vi.stubGlobal('fetch', http);
  try {
    await executeSelectedJob(a.id, a.approval, release, undefined, { clock });
    now += 100000;
    await processMailBatch(undefined, { clock });
    expect(http).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('preserves expired sessions, resets and MFA challenges', async () => {
  const a = await fixture();
  const user = await prisma.user.create({
    data: {
      email: 'fixture@example.test',
      fullName: 'Synthetic',
      passwordHash: 'not-a-real-password',
    },
  });
  await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: 'a'.repeat(64),
      csrfToken: 'b'.repeat(64),
      authVersion: 0,
      expiresAt: new Date(0),
    },
  });
  await prisma.passwordReset.create({
    data: {
      userId: user.id,
      tokenHash: 'c'.repeat(64),
      authVersion: 0,
      expiresAt: new Date(0),
    },
  });
  await prisma.mfaChallenge.create({
    data: {
      userId: user.id,
      tokenHash: 'd'.repeat(64),
      authVersion: 0,
      expiresAt: new Date(0),
    },
  });
  const before = await Promise.all([
    prisma.session.findMany(),
    prisma.passwordReset.findMany(),
    prisma.mfaChallenge.findMany(),
  ]);
  await executeSelectedJob(a.id, a.approval, release, async () => receipt, {
    clock,
  });
  expect(
    await Promise.all([
      prisma.session.findMany(),
      prisma.passwordReset.findMany(),
      prisma.mfaChallenge.findMany(),
    ]),
  ).toEqual(before);
});
it.each(['before-dispatch', 'during-dispatch'])(
  'actual process exit %s cannot be replayed',
  async (stage) => {
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { spawn } = await import('node:child_process');
    const a = await fixture();
    const dir = await mkdtemp(join(tmpdir(), 'cadna-crash-'));
    const file = join(dir, 'approval.json');
    try {
      await writeFile(file, JSON.stringify(a.approval), { mode: 0o600 });
      const exit = await new Promise<number | null>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          [
            '--import',
            'tsx',
            'tests/helpers/mail-selected-crash.ts',
            file,
            stage,
          ],
          {
            env: { ...process.env, NODE_ENV: 'test', MAIL_TRANSPORT: 'resend' },
            stdio: 'ignore',
          },
        );
        child.on('error', reject);
        child.on('exit', resolve);
      });
      expect(exit).toBe(stage === 'before-dispatch' ? 90 : 91);
      const reserved = await prisma.mailJob.findUniqueOrThrow({
        where: { id: a.id },
      });
      expect(reserved.controlledReservedAt).not.toBeNull();
      now += 100000;
      const send = vi.fn<Deliver>().mockResolvedValue(receipt);
      await processMailBatch(send, { clock });
      await expect(
        executeSelectedJob(a.id, a.approval, release, send, { clock }),
      ).rejects.toThrow();
      expect(send).not.toHaveBeenCalled();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  30000,
);
