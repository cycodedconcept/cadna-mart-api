import { z } from 'zod';
import { AppError } from '@/lib/errors.js';
import { mailSchema, type Deliver } from './mail.schema.js';

export type MailOutcome = 'permanent' | 'retryable' | 'ambiguous';
export class MailDeliveryError extends AppError {
  constructor(
    public outcome: MailOutcome,
    code: string,
    public retryAfterMs?: number,
  ) {
    super(502, 'Email submission failed', code);
  }
}
const configuration = z.object({
  apiKey: z.string().regex(/^re_[A-Za-z0-9_-]+$/),
  from: z.string().email(),
  timeoutMs: z.number().int().min(1000).max(30000),
});
const payload = mailSchema.extend({
  to: z
    .string()
    .email()
    .max(254)
    .regex(/^[^\r\n]+$/),
  subject: z
    .string()
    .max(998)
    .regex(/^[^\r\n]*$/),
  text: z.string().max(100000),
  html: z.string().max(100000).optional(),
});
const accepted = z.object({ id: z.string().uuid() });
const failure = (outcome: MailOutcome, code: string) =>
  new MailDeliveryError(outcome, code);

// Bounded body handling, including a response that stalls after headers arrive.
async function readResponse(response: Response): Promise<unknown> {
  if (!response.body) throw failure('ambiguous', 'MAIL_RESPONSE_INVALID');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16384) throw failure('ambiguous', 'MAIL_RESPONSE_INVALID');
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function createResendDeliver(
  options: { apiKey: string; from: string; timeoutMs: number },
  http: typeof fetch = (...args) => globalThis.fetch(...args),
): Deliver {
  const parsed = configuration.safeParse(options);
  if (!parsed.success) throw failure('permanent', 'MAIL_CONFIGURATION_INVALID');
  const config = parsed.data;
  return async (mail, id) => {
    const message = payload.safeParse(mail);
    if (!message.success || !z.string().uuid().safeParse(id).success)
      throw failure('permanent', 'MAIL_PAYLOAD_INVALID');
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(failure('ambiguous', 'MAIL_TIMEOUT'));
      }, config.timeoutMs);
    });
    const submit = async () => {
      const response = await http('https://api.resend.com/emails', {
        method: 'POST',
        redirect: 'error',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `cadna-mail/${id}`,
        },
        body: JSON.stringify({ from: config.from, ...message.data }),
      });
      if (response.status === 409 || response.status === 429) {
        let body: unknown;
        try {
          body = await readResponse(response);
        } catch {
          body = {};
        }
        const type = z.object({ name: z.string() }).safeParse(body);
        const name = type.success ? type.data.name : '';
        if (response.status === 409)
          throw failure(
            name === 'concurrent_idempotent_requests'
              ? 'retryable'
              : 'permanent',
            'MAIL_IDEMPOTENCY_CONFLICT',
          );
        if (['daily_quota_exceeded', 'monthly_quota_exceeded'].includes(name))
          throw failure('permanent', 'MAIL_PROVIDER_QUOTA');
        const retry = response.headers.get('retry-after');
        const seconds =
          retry && /^\d+(?:\.\d+)?$/.test(retry) ? Number(retry) : undefined;
        // Resend documents delta seconds. No unchecked date parsing or immediate negative retries.
        const delay =
          seconds !== undefined && Number.isFinite(seconds) && seconds <= 86400
            ? Math.ceil(seconds * 1000)
            : undefined;
        throw new MailDeliveryError('retryable', 'MAIL_RATE_LIMITED', delay);
      }
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        if (response.status === 429)
          throw failure('retryable', 'MAIL_RATE_LIMITED');
        if (response.status >= 500)
          throw failure('ambiguous', 'MAIL_PROVIDER_UNAVAILABLE');
        if ([401, 403].includes(response.status))
          throw failure('permanent', 'MAIL_PROVIDER_FORBIDDEN');
        if (response.status >= 400 && response.status < 500)
          throw failure('permanent', 'MAIL_PROVIDER_REJECTED');
        throw failure('ambiguous', 'MAIL_RESPONSE_INVALID');
      }
      const body = await readResponse(response);
      if (!accepted.safeParse(body).success)
        throw failure('ambiguous', 'MAIL_RESPONSE_INVALID');
      return {
        provider: 'resend' as const,
        messageId: accepted.parse(body).id,
      };
    };
    try {
      return await Promise.race([submit(), deadline]);
    } catch (error) {
      if (error instanceof MailDeliveryError) throw error;
      throw failure('ambiguous', 'MAIL_SUBMISSION_UNCONFIRMED');
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  };
}
