import { renderMail, type TemplateInput } from '@/lib/mail/mail.templates.js';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { digest, seal } from '@/modules/auth/auth.crypto.js';
import { mailSchema, type Mail } from '@/lib/mail/mail.schema.js';

// Call only inside the business transaction: no provider I/O, no detached enqueue.
export async function enqueueMail(
  tx: Prisma.TransactionClient,
  mail: Mail,
  expiresAt = new Date(Date.now() + 86400000),
  category = 'generic',
  validityHash?: string,
) {
  const id = randomUUID();
  const payload = mailSchema.parse(mail);
  const encoded = JSON.stringify(payload);
  // Existing MySQL TEXT column is byte bounded, including encryption overhead.
  if (Buffer.byteLength(encoded, 'utf8') > 40000)
    throw new Error('Mail payload exceeds supported size');
  await tx.mailJob.create({
    data: {
      id,
      expiresAt,
      state: 'pending',
      category,
      validityHash,
      payload: seal(encoded, `mail:${id}`),
    },
  });
  return id;
}

export async function sellerRecipients(
  tx: Prisma.TransactionClient,
  sellerId: string,
) {
  return tx.user.findMany({
    where: { sellerId, role: 'SELLER', active: true, seller: { active: true } },
    select: { id: true, email: true },
  });
}

export async function enqueueTemplate(
  tx: Prisma.TransactionClient,
  input: TemplateInput,
  expiresAt?: Date,
) {
  const validityHash =
    input.kind === 'password-reset' || input.kind === 'seller-invitation'
      ? digest(input.token)
      : undefined;
  return enqueueMail(
    tx,
    renderMail(input),
    expiresAt,
    input.kind,
    validityHash,
  );
}
