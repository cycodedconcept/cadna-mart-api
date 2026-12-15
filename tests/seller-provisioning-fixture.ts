import { randomUUID } from 'node:crypto';
import type { ProvisioningInput } from '../src/modules/seller/seller.provisioning.schema.js';
export function provisioningFixture(
  databaseUrl = process.env.DATABASE_URL_TEST!,
): ProvisioningInput {
  const url = new URL(databaseUrl);
  const code = `test-${randomUUID()}`;
  return {
    operationId: randomUUID(),
    approvalReference: 'test-approval',
    operatorReference: 'test-execution',
    reason: 'isolated-test',
    target: {
      kind: 'local-test',
      databaseHost: url.hostname,
      databasePort: Number(url.port || 3306),
      databaseName: url.pathname.slice(1),
      commitSha: 'a'.repeat(40),
    },
    seller: {
      code,
      name: 'Test business',
      pickupAddress: '1 Test Street',
      city: 'Lagos',
      state: 'Lagos',
      instructions: '',
      active: false,
      commissionBps: 0,
      pricingMode: 'included',
    },
    confirmation: `CREATE INACTIVE SELLER ${code}`,
  };
}
