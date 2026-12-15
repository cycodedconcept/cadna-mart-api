import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
  it,
  expect,
  vi,
} from 'vitest';
import { prisma } from '@/lib/prisma.js';
import { provisionSeller } from '@/modules/seller/seller.provisioning.service.js';
import * as auth from '@/modules/seller/seller.auth.js';
import { updateSeller } from '@/modules/management/management.service.js';
import { provisioningFixture } from '../seller-provisioning-fixture.js';
import { migrateTestDatabase, resetTestDatabase } from './database.js';
const url = process.env.DATABASE_URL_TEST!;
const runtime = { NODE_ENV: 'test', DATABASE_URL_TEST: url };
const run = (
  input = provisioningFixture(),
  mode: 'execute' | 'dry-run' | 'reconcile' = 'execute',
) => provisionSeller(prisma, input, mode, runtime, url);
beforeAll(() => migrateTestDatabase());
beforeEach(() => resetTestDatabase());
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await resetTestDatabase();
  await prisma.$disconnect();
});
it('dry-run is read-only; execution creates exactly one inactive business and atomic audit', async () => {
  const input = provisioningFixture();
  expect((await run(input, 'dry-run')).status).toBe('dry-run-valid');
  expect(await prisma.seller.count()).toBe(0);
  expect(await prisma.operatorAudit.count()).toBe(0);
  const result = await run(input);
  expect(result.status).toBe('created');
  expect(await prisma.seller.count()).toBe(1);
  expect(await prisma.operatorAudit.count()).toBe(1);
  const seller = await prisma.seller.findUniqueOrThrow({
    where: { code: input.seller.code },
  });
  expect(seller).toMatchObject(input.seller);
  expect(
    await prisma.operatorAudit.findUnique({
      where: { operationId: input.operationId },
    }),
  ).toMatchObject({
    sellerId: seller.id,
    operatorReference: input.operatorReference,
    action: 'SELLER_BUSINESS_PROVISIONED',
  });
  for (const count of [
    await prisma.user.count(),
    await prisma.sellerInvitation.count(),
    await prisma.session.count(),
    await prisma.product.count(),
    await prisma.mailJob.count(),
    await prisma.deliveryPricing.count(),
  ])
    expect(count).toBe(0);
});
it('rejects duplicate operation and duplicate code without changing existing records', async () => {
  const input = provisioningFixture();
  await run(input);
  await expect(run(input)).rejects.toThrow('OPERATION_ALREADY_RECORDED');
  await expect(run({ ...input, operationId: randomUUID() })).rejects.toThrow(
    'SELLER_CODE_EXISTS',
  );
  expect(await prisma.seller.count()).toBe(1);
  expect(await prisma.operatorAudit.count()).toBe(1);
});
it('concurrent duplicate attempts commit only one business and audit', async () => {
  const input = provisioningFixture();
  const results = await Promise.allSettled([
    run(input),
    run({ ...input, operationId: randomUUID() }),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(await prisma.seller.count()).toBe(1);
  expect(await prisma.operatorAudit.count()).toBe(1);
});
it('audit insertion failure rolls back the seller', async () => {
  const original = prisma.$transaction.bind(prisma);
  vi.spyOn(prisma, '$transaction').mockImplementation(((
    work: (tx: unknown) => Promise<unknown>,
  ) =>
    original(async (tx) => {
      const proxy = new Proxy(tx, {
        get(target, key) {
          return key === 'operatorAudit'
            ? {
                findUnique: target.operatorAudit.findUnique.bind(
                  target.operatorAudit,
                ),
                create: async () => {
                  throw new Error('private database failure');
                },
              }
            : Reflect.get(target, key);
        },
      });
      return work(proxy);
    })) as typeof prisma.$transaction);
  await expect(run()).rejects.toThrow('OUTCOME_UNKNOWN');
  expect(await prisma.seller.count()).toBe(0);
  expect(await prisma.operatorAudit.count()).toBe(0);
});
it('reconciles committed operations and rejects changed intent without writes', async () => {
  const input = provisioningFixture();
  expect((await run(input, 'reconcile')).status).toBe('not-found');
  await run(input);
  expect((await run(input, 'reconcile')).status).toBe('recorded');
  await expect(
    run({ ...input, reason: 'different' }, 'reconcile'),
  ).rejects.toThrow('RECONCILIATION_CONFLICT');
  expect(await prisma.seller.count()).toBe(1);
  expect(await prisma.operatorAudit.count()).toBe(1);
});
it('database identity mismatch causes no writes', async () => {
  const input = provisioningFixture();
  input.target.databaseName = 'different_test';
  await expect(run(input)).rejects.toThrow('TARGET_MISMATCH');
  expect(await prisma.seller.count()).toBe(0);
});
it('preserves activation, invitation, acceptance and seller login workflow', async () => {
  const input = provisioningFixture();
  const result = await run(input);
  const sellerId = result.sellerId!;
  const invitation = {
    sellerId,
    email: 'provision-test@example.invalid',
    fullName: 'Test Seller',
  };
  await expect(auth.invite(invitation)).rejects.toThrow(
    'Active seller not found',
  );
  await expect(
    auth.invite({ ...invitation, sellerId: randomUUID() }),
  ).rejects.toThrow('Active seller not found');
  const {
    code: _code,
    commissionBps: _commission,
    pricingMode: _pricing,
    ...fields
  } = input.seller;
  void _code;
  void _commission;
  void _pricing;
  await updateSeller(sellerId, { ...fields, active: true });
  const token = await auth.invite(invitation);
  const accepted = await auth.accept(token.token, 'Test-seller-password-123!');
  expect(accepted.sellerId).toBe(sellerId);
  await expect(
    auth.accept(token.token, 'Test-seller-password-123!'),
  ).rejects.toThrow('Invalid or expired invitation');
  const login = await auth.login(invitation.email, 'Test-seller-password-123!');
  expect(login.user.role).toBe('SELLER');
  expect(login.user.sellerId).toBe(sellerId);
  await updateSeller(sellerId, { ...fields, active: false });
  expect(await prisma.session.count()).toBe(0);
  await expect(
    auth.login(invitation.email, 'Test-seller-password-123!'),
  ).rejects.toThrow();
});
it('reconciles a committed write after a lost acknowledgement without repeating it', async () => {
  const input = provisioningFixture();
  const original = prisma.$transaction.bind(prisma);
  const call = vi.spyOn(prisma, '$transaction').mockImplementationOnce(((
    work: Parameters<typeof original>[0],
  ) =>
    original(work).then(() => {
      throw new Error('connection lost after commit');
    })) as unknown as typeof prisma.$transaction);
  await expect(run(input)).rejects.toThrow('OUTCOME_UNKNOWN');
  expect(call).toHaveBeenCalledTimes(1);
  call.mockRestore();
  expect((await run(input, 'reconcile')).status).toBe('recorded');
  expect(await prisma.seller.count()).toBe(1);
  expect(await prisma.operatorAudit.count()).toBe(1);
});

it('command defaults to dry-run and supports execute/reconcile through bounded stdin', () => {
  const input = provisioningFixture();
  const invoke = (args: string[]) =>
    spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/provision-seller.ts', ...args],
      {
        input: JSON.stringify(input),
        encoding: 'utf8',
        env: process.env,
        timeout: 15000,
      },
    );
  for (const [args, status] of [
    [[], 'dry-run-valid'],
    [['--execute'], 'created'],
    [['--reconcile'], 'recorded'],
  ] as const) {
    const result = invoke([...args]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout).status).toBe(status);
    expect(result.stdout).not.toContain(input.seller.pickupAddress);
  }
  const duplicate = invoke(['--execute']);
  expect(duplicate.status).toBe(1);
  expect(duplicate.stderr).toBe('{"error":"OPERATION_ALREADY_RECORDED"}\n');
});
it('checks the actual connected database inside the transaction', async () => {
  const input = provisioningFixture();
  input.target.databaseName = 'different_test';
  const claimed = new URL(url);
  claimed.pathname = '/different_test';
  await expect(
    provisionSeller(
      prisma,
      input,
      'execute',
      { NODE_ENV: 'test', DATABASE_URL_TEST: claimed.href },
      claimed.href,
    ),
  ).rejects.toThrow('TARGET_MISMATCH');
  expect(await prisma.seller.count()).toBe(0);
});
it('audit foreign key rejects missing sellers and prevents audited seller deletion', async () => {
  const input = provisioningFixture();
  await run(input);
  const audit = await prisma.operatorAudit.findUniqueOrThrow({
    where: { operationId: input.operationId },
  });
  await expect(
    prisma.operatorAudit.create({
      data: {
        ...audit,
        id: randomUUID(),
        operationId: randomUUID(),
        sellerId: randomUUID(),
      },
    }),
  ).rejects.toMatchObject({ code: 'P2003' });
  await expect(
    prisma.seller.delete({ where: { id: audit.sellerId } }),
  ).rejects.toMatchObject({ code: 'P2003' });
  expect(await prisma.operatorAudit.count()).toBe(1);
});
