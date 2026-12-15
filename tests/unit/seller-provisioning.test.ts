import { describe, it, expect, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { provisioningFixture } from '../seller-provisioning-fixture.js';
import { provisioningInput } from '@/modules/seller/seller.provisioning.schema.js';
import {
  verifyInheritedConfiguration,
  verifyOperatorTarget,
} from '@/lib/operator-target.js';
import { provisionSeller } from '@/modules/seller/seller.provisioning.service.js';
const url = 'mysql://test:test@127.0.0.1:3306/operator_test';
const runtime = { NODE_ENV: 'test', DATABASE_URL_TEST: url };
describe('operator input and target controls', () => {
  it('accepts explicit inactive business and complete commercial terms', () => {
    expect(
      provisioningInput.parse(provisioningFixture(url)).seller.active,
    ).toBe(false);
  });
  it.each([
    { active: true },
    { commissionBps: -1 },
    { commissionBps: 10001 },
    { commissionBps: 0.5 },
    { pricingMode: 'automatic' },
    { code: 'UPPER CASE' },
    { code: 'a'.repeat(81) },
    { name: 'x' },
    { pickupAddress: '' },
    { city: '' },
    { state: '' },
    { instructions: 'x'.repeat(5001) },
    { ownerId: 'untrusted' },
    { commissionBps: undefined },
  ])('rejects invalid seller %j', (patch) => {
    const input = provisioningFixture(url);
    expect(
      provisioningInput.safeParse({
        ...input,
        seller: { ...input.seller, ...patch },
      }).success,
    ).toBe(false);
  });
  it('rejects unknown envelope and target fields', () => {
    const input = provisioningFixture(url);
    expect(
      provisioningInput.safeParse({ ...input, password: 'secret' }).success,
    ).toBe(false);
    expect(
      provisioningInput.safeParse({
        ...input,
        target: { ...input.target, bypass: true },
      }).success,
    ).toBe(false);
  });
  it('allows only verified loopback test targets', () => {
    const input = provisioningFixture(url);
    expect(() => verifyOperatorTarget(input, runtime, url)).not.toThrow();
    for (const bad of [
      'mysql://test@external.test/operator_test',
      'mysql://test@127.0.0.1/application',
      'bad-url',
      url.replace(':3306/', ':3307/'),
      `${url}?socket=/tmp/untrusted.sock`,
    ])
      expect(() => verifyOperatorTarget(input, runtime, bad)).toThrow(
        'TARGET_MISMATCH',
      );
    expect(() =>
      verifyOperatorTarget(input, { ...runtime, NODE_ENV: 'production' }, url),
    ).toThrow('TARGET_MISMATCH');
    expect(() =>
      verifyOperatorTarget(
        input,
        { ...runtime, RAILWAY_PROJECT_ID: 'unexpected' },
        url,
      ),
    ).toThrow('TARGET_MISMATCH');
  });
  it('pins Railway runtime identity and requires inherited configuration', () => {
    const input = provisioningFixture(url);
    input.target = {
      ...input.target,
      kind: 'railway-staging',
      databaseHost: 'mysql.railway.internal',
      databaseName: 'railway',
      projectId: 'ab66d155-fe5d-4ef3-811d-06fd423504d0',
      environmentId: '88abb218-3093-43c6-8ee4-87210febdbef',
      serviceId: 'c69b74cf-29e7-459f-a58f-896d384f5224',
    };
    const databaseUrl = 'mysql://test@mysql.railway.internal/railway';
    const env = {
      NODE_ENV: 'production',
      DATABASE_URL: databaseUrl,
      AUTH_ENCRYPTION_KEY: 'a'.repeat(64),
      RAILWAY_PROJECT_ID: input.target.projectId,
      RAILWAY_ENVIRONMENT_ID: input.target.environmentId,
      RAILWAY_SERVICE_ID: input.target.serviceId,
      RAILWAY_GIT_COMMIT_SHA: input.target.commitSha,
    };
    expect(() => verifyInheritedConfiguration(input, env)).not.toThrow();
    expect(() => verifyOperatorTarget(input, env, databaseUrl)).not.toThrow();
    for (const key of Object.keys(env)) {
      expect(() =>
        verifyInheritedConfiguration(input, { ...env, [key]: undefined }),
      ).toThrow('CONFIGURATION_INVALID');
    }
    expect(() =>
      verifyOperatorTarget(
        input,
        { ...env, RAILWAY_GIT_COMMIT_SHA: 'b'.repeat(40) },
        databaseUrl,
      ),
    ).toThrow('TARGET_MISMATCH');
    expect(() =>
      verifyOperatorTarget(
        input,
        { ...env, RAILWAY_SERVICE_ID: 'other' },
        databaseUrl,
      ),
    ).toThrow('TARGET_MISMATCH');
  });
  it('rejects missing confirmation before accessing a database', async () => {
    const db = { $transaction: vi.fn() };
    const input = provisioningFixture(url);
    delete input.confirmation;
    await expect(
      provisionSeller(
        db as unknown as PrismaClient,
        input,
        'execute',
        runtime,
        url,
      ),
    ).rejects.toThrow('CONFIRMATION_REQUIRED');
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it('sanitizes transaction failures and never retries', async () => {
    const db = {
      $transaction: vi
        .fn()
        .mockRejectedValue(new Error('mysql://secret:password@host/db')),
    };
    await expect(
      provisionSeller(
        db as unknown as PrismaClient,
        provisioningFixture(url),
        'execute',
        runtime,
        url,
      ),
    ).rejects.toThrow(/^PROVISIONING_FAILED$/);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });
});
