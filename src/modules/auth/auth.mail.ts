import type { Deliver } from '@/lib/mail/mail.schema.js';
import { deliverSnapshot, snapshotMail } from '@/lib/mail/mail.delivery.js';
export { mailSchema, type Mail, type Deliver } from '@/lib/mail/mail.schema.js';
export { processMailBatch } from '@/modules/mail/mail.worker.js';
// Compatibility entrypoint. The durable worker uses its persisted snapshot directly.
export const deliverMail: Deliver = (mail, id) =>
  deliverSnapshot(snapshotMail(mail), id);
