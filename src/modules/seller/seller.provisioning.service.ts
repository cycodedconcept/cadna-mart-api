import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import {
  OperatorError,
  verifyOperatorTarget,
} from '../../lib/operator-target.js';
import {
  provisioningInput,
  type ProvisioningMode,
} from './seller.provisioning.schema.js';
import {
  provisioningTransaction,
  verifyDatabase,
} from './seller.provisioning.repository.js';
export async function provisionSeller(
  db: PrismaClient,
  raw: unknown,
  mode: ProvisioningMode,
  runtime: NodeJS.ProcessEnv,
  databaseUrl: string,
) {
  const parsed = provisioningInput.safeParse(raw);
  if (!parsed.success) throw new OperatorError('INPUT_INVALID');
  const input = parsed.data;
  if (!['execute', 'dry-run', 'reconcile'].includes(mode))
    throw new OperatorError('INPUT_INVALID');
  verifyOperatorTarget(input, runtime, databaseUrl);
  if (
    mode === 'execute' &&
    input.confirmation !== `CREATE INACTIVE SELLER ${input.seller.code}`
  )
    throw new OperatorError('CONFIRMATION_REQUIRED');
  const { confirmation: _confirmation, ...intent } = input;
  void _confirmation;
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(intent))
    .digest('hex');
  let attemptedWrite = false;
  try {
    return await provisioningTransaction(db, async (tx) => {
      await verifyDatabase(tx, input.target.databaseName);
      const audit = await tx.operatorAudit.findUnique({
        where: { operationId: input.operationId },
      });
      const existing = await tx.seller.findUnique({
        where: { code: input.seller.code },
      });
      if (mode === 'reconcile') {
        if (
          audit &&
          audit.inputHash === fingerprint &&
          existing?.id === audit.sellerId
        )
          return {
            status: 'recorded',
            operationId: input.operationId,
            sellerId: audit.sellerId,
            code: existing.code,
          };
        if (audit || existing)
          throw new OperatorError('RECONCILIATION_CONFLICT');
        return { status: 'not-found', operationId: input.operationId };
      }
      if (audit) throw new OperatorError('OPERATION_ALREADY_RECORDED');
      if (existing) throw new OperatorError('SELLER_CODE_EXISTS');
      if (mode === 'dry-run')
        return {
          status: 'dry-run-valid',
          operationId: input.operationId,
          code: input.seller.code,
        };
      attemptedWrite = true;
      const seller = await tx.seller.create({ data: input.seller });
      await tx.operatorAudit.create({
        data: {
          operationId: input.operationId,
          sellerId: seller.id,
          action: 'SELLER_BUSINESS_PROVISIONED',
          approvalReference: input.approvalReference,
          operatorReference: input.operatorReference,
          reason: input.reason,
          buildId: input.target.commitSha,
          inputHash: fingerprint,
        },
      });
      return {
        status: 'created',
        operationId: input.operationId,
        sellerId: seller.id,
        code: seller.code,
        active: false,
      };
    });
  } catch (error) {
    if (error instanceof OperatorError) throw error;
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new OperatorError('DUPLICATE_CONFLICT');
    // Never retry. A lost commit acknowledgement must be reconciled read-only.
    throw new OperatorError(
      attemptedWrite ? 'OUTCOME_UNKNOWN' : 'PROVISIONING_FAILED',
    );
  }
}
