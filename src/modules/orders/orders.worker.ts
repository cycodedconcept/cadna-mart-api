import { processRefundBatch } from '@/modules/refunds/refunds.service.js';
import { setTimeout } from 'node:timers/promises';
import { prisma } from '@/lib/prisma.js';
import { logger } from '@/lib/logger.js';
import { processOrderBatch } from './orders.lifecycle.js';
let stopping = false;
const controller = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    stopping = true;
    controller.abort();
  });
try {
  do {
    const result = await processOrderBatch();
    logger.info(result, 'Order reconciliation batch finished');
    const refunds = await processRefundBatch();
    logger.info(refunds, 'Refund reconciliation batch finished');
    if (process.argv.includes('--once') || stopping) break;
    await setTimeout(5000, undefined, { signal: controller.signal }).catch(
      () => {},
    );
  } while (!stopping);
} catch {
  logger.error('Order reconciliation worker failed');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
