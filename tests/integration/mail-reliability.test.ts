import {
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  it,
  expect,
  vi,
} from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma.js';
import { env } from '@/config/env.js';
import { seal, unseal, digest } from '@/modules/auth/auth.crypto.js';
import { enqueueMail, enqueueTemplate } from '@/modules/mail/mail.outbox.js';
import { processMailBatch, retryDelay } from '@/modules/mail/mail.worker.js';
import * as repository from '@/modules/mail/mail.repository.js';
import { MailDeliveryError } from '@/lib/mail/resend.transport.js';
import { type Deliver } from '@/lib/mail/mail.schema.js';
import { snapshotMail, transportIdentity } from '@/lib/mail/mail.delivery.js';
import { migrateTestDatabase, resetTestDatabase } from './database.js';
import { seedSellers, onboardedSellers } from '@/modules/delivery/sellers.js';
const original = { ...env };
let nowMs: number;
const clock = async () => new Date(nowMs);
const options = { clock, random: () => 0 };
const message = {
  to: 'synthetic@example.test',
  subject: 'Synthetic',
  text: 'private-synthetic-body',
  html: '<p>Synthetic</p>',
};
const receipt = {
  provider: 'resend' as const,
  messageId: 'e494e9ad-8b75-48bd-bc55-008048e78e28',
};
beforeAll(() => migrateTestDatabase());
beforeEach(async () => {
  await resetTestDatabase();
  nowMs = Date.now() + 2000;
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
async function create() {
  const id = await prisma.$transaction((tx) =>
    enqueueMail(tx, message, new Date(nowMs + 48 * 3600000)),
  );
  await prisma.mailJob.update({
    where: { id },
    data: { availableAt: new Date(nowMs) },
  });
  return id;
}
const row = (id: string) => prisma.mailJob.findUniqueOrThrow({ where: { id } });
const batch = (deliver: Deliver = async () => receipt) =>
  processMailBatch(deliver, options);
it('atomically claims once across competing workers and retains accepted metadata', async () => {
  const id = await create();
  const send = vi.fn<Deliver>().mockResolvedValue(receipt);
  await Promise.all([batch(send), batch(send)]);
  expect(send).toHaveBeenCalledTimes(1);
  const job = await row(id);
  expect(job.state).toBe('provider_accepted');
  expect(job.attempts).toBe(1);
  expect(job.providerMessageId).toBe(receipt.messageId);
  expect(job.acceptedAt).not.toBeNull();
  expect(job.claimId).toBeNull();
  expect(job.requestSnapshot).not.toContain(message.to);
  expect(job.requestSnapshot).not.toContain(message.text);
  expect(unseal(job.payload, `mail:${id}`)).toBe('{}');
});
it('stale claim cannot overwrite after lease expiry and safe recovery gets a new claim', async () => {
  const id = await create();
  const first = await repository.claimJob(id, await clock());
  expect(first).not.toBeNull();
  expect(await repository.claimJob(id, await clock())).toBeNull();
  nowMs += repository.LEASE_MS + 1;
  await repository.recoverExpiredClaims(await clock());
  expect((await row(id)).state).toBe('retry_scheduled');
  nowMs += 30001;
  const second = await repository.claimJob(id, await clock());
  expect(second!.claimId).not.toBe(first!.claimId);
  expect(
    (
      await repository.fencedUpdate(first!, await clock(), {
        state: 'provider_accepted',
      })
    ).count,
  ).toBe(0);
});
it('marks intent before I/O and ignores a late success after lease loss', async () => {
  const id = await create();
  let finish!: (value: typeof receipt) => void;
  let started!: () => void;
  const reached = new Promise<void>((r) => (started = r));
  const response = new Promise<typeof receipt>((r) => (finish = r));
  const running = batch(async () => {
    started();
    return response;
  });
  await reached;
  expect((await row(id)).submissionStartedAt).not.toBeNull();
  nowMs += repository.LEASE_MS + 1;
  await repository.recoverExpiredClaims(await clock());
  finish(receipt);
  await running;
  expect((await row(id)).state).toBe('retry_scheduled');
  expect((await row(id)).uncertain).toBe(true);
  nowMs += 30001;
  await batch();
  expect((await row(id)).state).toBe('provider_accepted');
});
it('keeps uncertain evidence when database persistence fails after provider acceptance', async () => {
  const id = await create();
  const actual = repository.fencedUpdate;
  vi.spyOn(repository, 'fencedUpdate').mockImplementation(
    async (job, now, data) => {
      if (data.state === 'provider_accepted')
        throw new Error('synthetic db fault');
      return actual(job, now, data);
    },
  );
  await expect(batch()).rejects.toThrow('synthetic db fault');
  expect((await row(id)).state).toBe('processing');
  vi.restoreAllMocks();
  nowMs += repository.LEASE_MS + 1;
  await repository.recoverExpiredClaims(await clock());
  expect((await row(id)).uncertain).toBe(true);
  nowMs += 30001;
  await batch();
  expect((await row(id)).state).toBe('provider_accepted');
  expect((await row(id)).attempts).toBe(2);
});
it('retries immutable sender and body under the same key after config/payload edits', async () => {
  const id = await create();
  const firstFrom = env.MAIL_FROM;
  const calls: string[] = [];
  vi.mocked(fetch).mockImplementation(async (_url, init) => {
    calls.push(JSON.stringify({ body: init!.body, headers: init!.headers }));
    return calls.length === 1
      ? new Response('{}', { status: 429 })
      : new Response(JSON.stringify({ id: receipt.messageId }));
  });
  await processMailBatch(undefined, options);
  const saved = await row(id);
  expect(saved.state).toBe('retry_scheduled');
  env.MAIL_FROM = 'different@example.test';
  await prisma.mailJob.update({
    where: { id },
    data: {
      payload: seal(
        JSON.stringify({ ...message, text: 'changed' }),
        `mail:${id}`,
      ),
    },
  });
  nowMs = saved.availableAt.getTime() + 1;
  await processMailBatch(undefined, options);
  expect(calls).toHaveLength(2);
  expect(calls[1]).toBe(calls[0]);
  expect(calls[0]).toContain(firstFrom);
  expect((await row(id)).state).toBe('provider_accepted');
});
it.each([
  'MAIL_TIMEOUT',
  'MAIL_SUBMISSION_UNCONFIRMED',
  'MAIL_RESPONSE_INVALID',
  'MAIL_PROVIDER_UNAVAILABLE',
])(
  'recovers ambiguous Resend %s only within the safety window',
  async (code) => {
    const id = await create();
    await batch(async () => {
      throw new MailDeliveryError('ambiguous', code);
    });
    let job = await row(id);
    expect(job.state).toBe('retry_scheduled');
    expect(job.uncertain).toBe(true);
    nowMs = job.firstSubmittedAt!.getTime() + repository.IDEMPOTENCY_MS;
    await batch();
    job = await row(id);
    expect(job.state).toBe('ambiguous');
    expect(job.failureCode).toBe('MAIL_IDEMPOTENCY_WINDOW_EXPIRED');
    expect(job.attempts).toBe(1);
  },
);
it.each(['smtp', 'file'] as const)(
  'quarantines %s uncertain sends without automatic retry',
  async (provider) => {
    env.MAIL_TRANSPORT = provider;
    const id = await create();
    const send = vi
      .fn<Deliver>()
      .mockRejectedValue(new Error('private-body secret-key'));
    await batch(send);
    nowMs += 120000;
    await batch(send);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await row(id)).state).toBe('ambiguous');
    expect((await row(id)).failureCode).toBe('MAIL_SUBMISSION_UNCONFIRMED');
  },
);
it('does not resend after provider credential identity changes', async () => {
  const id = await create();
  await batch(async () => {
    throw new MailDeliveryError('ambiguous', 'MAIL_TIMEOUT');
  });
  nowMs = (await row(id)).availableAt.getTime() + 1;
  env.RESEND_API_KEY = 're_changedFixture';
  const send = vi.fn<Deliver>();
  await batch(send);
  expect(send).not.toHaveBeenCalled();
  expect((await row(id)).state).toBe('ambiguous');
});
it('honors Retry-After, caps attempts at five and applies backoff', async () => {
  const id = await create();
  const send = vi
    .fn<Deliver>()
    .mockRejectedValue(
      new MailDeliveryError('retryable', 'MAIL_RATE_LIMITED', 120000),
    );
  for (let n = 1; n <= 5; n++) {
    const before = nowMs;
    await batch(send);
    const job = await row(id);
    expect(job.attempts).toBe(n);
    if (n < 5) {
      expect(job.availableAt.getTime() - before).toBeGreaterThanOrEqual(120000);
      nowMs = job.availableAt.getTime() + 1;
    }
  }
  expect((await row(id)).state).toBe('permanently_failed');
  await batch(send);
  expect(send).toHaveBeenCalledTimes(5);
  expect(retryDelay(1, 0)).toBe(30000);
  expect(retryDelay(5, 1)).toBe(600000);
  expect(retryDelay(100, 1)).toBe(1800000);
});
it('does not truncate Retry-After into an early retry past message expiry', async () => {
  const id = await create();
  await prisma.mailJob.update({
    where: { id },
    data: { expiresAt: new Date(nowMs + 60000) },
  });
  await batch(async () => {
    throw new MailDeliveryError('retryable', 'MAIL_RATE_LIMITED', 7200000);
  });
  expect((await row(id)).state).toBe('cancelled');
});
it.each([
  'MAIL_PROVIDER_FORBIDDEN',
  'MAIL_CONFIGURATION_INVALID',
  'MAIL_PROVIDER_QUOTA',
])(
  'pauses provider after %s; queued jobs do not form a send storm',
  async (code) => {
    const first = await create();
    const second = await create();
    const send = vi
      .fn<Deliver>()
      .mockRejectedValue(new MailDeliveryError('permanent', code));
    await batch(send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      (
        await prisma.mailProviderControl.findUniqueOrThrow({
          where: { provider: 'resend' },
        })
      ).paused,
    ).toBe(true);
    expect(
      [(await row(first)).state, (await row(second)).state].sort(),
    ).toEqual(['permanently_failed', 'retry_scheduled']);
    nowMs += 3600000;
    await batch(send);
    expect(send).toHaveBeenCalledTimes(1);
  },
);
it('permanent invalid request is not retried and error details stay sanitized', async () => {
  const id = await create();
  await batch(async () => {
    throw new MailDeliveryError('permanent', 'secret recipient@example.test');
  });
  const job = await row(id);
  expect(job.state).toBe('permanently_failed');
  expect(job.failureCode).toBe('MAIL_SUBMISSION_UNCONFIRMED');
  expect(
    JSON.stringify(await repository.mailHealth(await clock())),
  ).not.toContain('example.test');
});
it('quarantines unknown legacy rows without parsing or altering original ciphertext', async () => {
  const id = randomUUID();
  const cipher = seal(JSON.stringify(message), `mail:${id}`);
  await prisma.mailJob.create({
    data: { id, payload: cipher, expiresAt: new Date(nowMs - 1), attempts: 2 },
  });
  const send = vi.fn<Deliver>();
  await batch(send);
  const job = await row(id);
  expect(job.state).toBe('ambiguous');
  expect(job.category).toBe('legacy');
  expect(job.payload).toBe(cipher);
  expect(send).not.toHaveBeenCalled();
});
it('stops before claims and between messages on graceful shutdown', async () => {
  const id = await create();
  const send = vi.fn<Deliver>();
  await processMailBatch(send, { ...options, shouldStop: () => true });
  expect(send).not.toHaveBeenCalled();
  expect((await row(id)).state).toBe('pending');
  let stopping = false;
  await create();
  await processMailBatch(
    async () => {
      stopping = true;
      return receipt;
    },
    { ...options, shouldStop: () => stopping },
  );
  expect(await prisma.mailJob.count({ where: { state: 'pending' } })).toBe(1);
});
it('cancels expired ordinary jobs without deleting evidence', async () => {
  const id = await create();
  await prisma.mailJob.update({
    where: { id },
    data: { expiresAt: new Date(nowMs - 1) },
  });
  const send = vi.fn<Deliver>();
  await batch(send);
  expect(send).not.toHaveBeenCalled();
  expect((await row(id)).state).toBe('cancelled');
});
it.each(['expired', 'superseded', 'consumed', 'version-changed'])(
  'cancels %s password reset before sending',
  async (reason) => {
    const token = 'a'.repeat(64);
    const user = await prisma.user.create({
      data: {
        email: 'synthetic@example.test',
        fullName: 'Synthetic',
        passwordHash: 'unused',
      },
    });
    await prisma.passwordReset.create({
      data: {
        tokenHash: digest(token),
        userId: user.id,
        authVersion: 0,
        expiresAt: new Date(nowMs + 60000),
      },
    });
    const id = await prisma.$transaction((tx) =>
      enqueueTemplate(
        tx,
        { kind: 'password-reset', audience: 'customer', to: user.email, token },
        new Date(nowMs + 60000),
      ),
    );
    if (reason === 'expired') nowMs += 60001;
    else if (reason === 'version-changed')
      await prisma.user.update({
        where: { id: user.id },
        data: { authVersion: { increment: 1 } },
      });
    else await prisma.passwordReset.deleteMany();
    const send = vi.fn<Deliver>();
    await batch(send);
    expect(send).not.toHaveBeenCalled();
    expect((await row(id)).state).toBe('cancelled');
  },
);
it.each(['expired', 'revoked', 'accepted', 'superseded', 'business-suspended'])(
  'cancels %s seller invitation',
  async (reason) => {
    await seedSellers(prisma);
    const token = 'b'.repeat(64);
    const sellerId = onboardedSellers[0].id;
    await prisma.sellerInvitation.create({
      data: {
        tokenHash: digest(token),
        email: 'synthetic@example.test',
        fullName: 'Synthetic',
        sellerId,
        expiresAt: new Date(nowMs + 60000),
      },
    });
    const id = await prisma.$transaction((tx) =>
      enqueueTemplate(
        tx,
        {
          kind: 'seller-invitation',
          audience: 'seller',
          to: message.to,
          token,
        },
        new Date(nowMs + 60000),
      ),
    );
    if (reason === 'expired') nowMs += 60001;
    else if (reason === 'business-suspended')
      await prisma.seller.update({
        where: { id: sellerId },
        data: { active: false },
      });
    else await prisma.sellerInvitation.deleteMany();
    const send = vi.fn<Deliver>();
    await batch(send);
    expect(send).not.toHaveBeenCalled();
    expect((await row(id)).state).toBe('cancelled');
  },
);
it('rechecks business validity immediately before submission', async () => {
  const id = await create();
  const actual = repository.fencedUpdate;
  vi.spyOn(repository, 'fencedUpdate').mockImplementation(
    async (job, now, data) => {
      const result = await actual(job, now, data);
      if (data.requestSnapshot) nowMs += 49 * 3600000;
      return result;
    },
  );
  const send = vi.fn<Deliver>();
  await batch(send);
  expect(send).not.toHaveBeenCalled();
  expect((await row(id)).submissionStartedAt).toBeNull();
});
it('recovers crashed submission with unchanged key/snapshot and quarantines exhausted ambiguity', async () => {
  const id = await create();
  const snapshot = snapshotMail(message);
  await prisma.mailJob.update({
    where: { id },
    data: {
      state: 'processing',
      claimId: randomUUID(),
      leaseUntil: new Date(nowMs - 1),
      provider: 'resend',
      transportIdentity: transportIdentity('resend'),
      requestSnapshot: seal(JSON.stringify(snapshot), `mail-request:${id}`),
      firstSubmittedAt: new Date(nowMs - 120000),
      submissionStartedAt: new Date(nowMs - 120000),
      attempts: 5,
    },
  });
  const send = vi.fn<Deliver>();
  await batch(send);
  expect(send).not.toHaveBeenCalled();
  expect((await row(id)).state).toBe('ambiguous');
});
