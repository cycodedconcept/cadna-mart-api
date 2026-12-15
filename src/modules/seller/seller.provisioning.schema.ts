import { z } from 'zod';
import { sellerBody } from './seller.schema.js';
const reference = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/);
const target = z.strictObject({
  kind: z.enum(['local-test', 'railway-staging']),
  databaseHost: z.string().min(1).max(253),
  databasePort: z.number().int().min(1).max(65535),
  databaseName: z
    .string()
    .regex(/^[a-zA-Z0-9_]+$/)
    .max(64),
  projectId: z.uuid().optional(),
  environmentId: z.uuid().optional(),
  serviceId: z.uuid().optional(),
  commitSha: z.string().regex(/^[a-f0-9]{40}$/),
});
export const provisioningInput = z.strictObject({
  operationId: z.uuid(),
  approvalReference: reference,
  operatorReference: reference,
  reason: reference,
  target,
  seller: sellerBody.extend({
    code: z
      .string()
      .max(80)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    active: z.literal(false),
    commissionBps: z.number().int().min(0).max(10000),
    pricingMode: z.enum(['included', 'markup']),
  }),
  confirmation: z.string().max(160).optional(),
});
export type ProvisioningInput = z.infer<typeof provisioningInput>;
export type ProvisioningMode = 'dry-run' | 'execute' | 'reconcile';
