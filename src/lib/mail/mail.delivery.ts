import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { env } from '@/config/env.js';
import { digest } from '@/modules/auth/auth.crypto.js';
import {
  mailSchema,
  type Mail,
  type SubmissionReceipt,
} from './mail.schema.js';
import { createResendDeliver, MailDeliveryError } from './resend.transport.js';
export const snapshotSchema = z.strictObject({
  version: z.literal(1),
  provider: z.enum(['resend', 'smtp', 'file']),
  from: z.string().email(),
  mail: mailSchema,
});
export type MailSnapshot = z.infer<typeof snapshotSchema>;
export function transportIdentity(provider: string): string {
  if (provider === 'resend')
    return digest(JSON.stringify([provider, env.RESEND_API_KEY ?? '']));
  if (provider === 'smtp')
    return digest(
      JSON.stringify([
        provider,
        env.SMTP_HOST,
        env.SMTP_PORT,
        env.SMTP_SECURE,
        env.SMTP_USER,
        env.SMTP_PASSWORD,
      ]),
    );
  return digest(JSON.stringify([provider, resolve('.local-mail')]));
}
export function snapshotMail(mail: Mail): MailSnapshot {
  return snapshotSchema.parse({
    version: 1,
    provider: env.MAIL_TRANSPORT,
    from: env.MAIL_FROM,
    mail,
  });
}
export async function deliverSnapshot(
  snapshot: MailSnapshot,
  id: string,
): Promise<SubmissionReceipt> {
  const { provider, mail, from } = snapshot;
  if (provider === 'resend') {
    const receipt = await createResendDeliver({
      apiKey: env.RESEND_API_KEY!,
      from,
      timeoutMs: env.RESEND_TIMEOUT_MS,
    })(mail, id);
    if (!receipt)
      throw new MailDeliveryError('ambiguous', 'MAIL_RESPONSE_INVALID');
    return receipt;
  }
  if (provider === 'file') {
    await mkdir(resolve('.local-mail'), { recursive: true, mode: 0o700 });
    await writeFile(
      resolve('.local-mail', `${id}.json`),
      JSON.stringify(mail, null, 2),
      { mode: 0o600 },
    );
    return { provider: 'file', messageId: id };
  }
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    requireTLS: !env.SMTP_SECURE,
    auth: env.SMTP_USER
      ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD }
      : undefined,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    logger: false,
    debug: false,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      transport.sendMail({ ...mail, from, messageId: `<${id}@cadna.local>` }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new MailDeliveryError('ambiguous', 'MAIL_TIMEOUT')),
          30000,
        );
      }),
    ]);
    const messageId = `<${id}@cadna.local>`;
    return { provider: 'smtp', messageId };
  } catch (error) {
    if (error instanceof MailDeliveryError) throw error;
    const code =
      typeof error === 'object' && error !== null && 'responseCode' in error
        ? Number(error.responseCode)
        : 0;
    if (code === 530 || code === 535)
      throw new MailDeliveryError('permanent', 'MAIL_PROVIDER_FORBIDDEN');
    if (code >= 500 && code <= 599)
      throw new MailDeliveryError('permanent', 'MAIL_PROVIDER_REJECTED');
    if (code >= 400 && code <= 499)
      throw new MailDeliveryError('retryable', 'MAIL_PROVIDER_TEMPORARY');
    throw new MailDeliveryError('ambiguous', 'MAIL_SUBMISSION_UNCONFIRMED');
  } finally {
    clearTimeout(timer);
    transport.close();
  }
}
