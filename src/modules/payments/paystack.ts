import { z } from 'zod';
import { env } from '@/config/env.js';
import { AppError } from '@/lib/errors.js';
import { initializedSchema, verifiedSchema } from './payments.schema.js';
export function config() {
  if (!env.PAYSTACK_SECRET_KEY || !env.PAYSTACK_CALLBACK_URL)
    throw new AppError(
      503,
      'Payments are not configured',
      'PAYMENTS_UNAVAILABLE',
    );
  return {
    secret: env.PAYSTACK_SECRET_KEY,
    callbackUrl: env.PAYSTACK_CALLBACK_URL,
    mode: env.PAYSTACK_SECRET_KEY.startsWith('sk_live_') ? 'live' : 'test',
  };
}
export async function call<T extends z.ZodType>(
  path: string,
  schema: T,
  body?: object,
): Promise<z.infer<T>> {
  const { secret } = config();
  try {
    const response = await fetch(`https://api.paystack.co${path}`, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error('Provider HTTP failure');
    const result = schema.safeParse(await response.json());
    if (!result.success) throw new Error('Invalid provider response');
    return result.data;
  } catch {
    throw new AppError(
      502,
      'Payment provider is unavailable; retry or verify this payment',
      'PAYSTACK_ERROR',
    );
  }
}
export async function initialize(input: {
  reference: string;
  amount: bigint;
  email: string;
  orderId: string;
}) {
  const result = await call('/transaction/initialize', initializedSchema, {
    reference: input.reference,
    amount: input.amount.toString(),
    email: input.email,
    currency: 'NGN',
    callback_url: config().callbackUrl,
    metadata: JSON.stringify({ orderId: input.orderId }),
  });
  if (result.data.reference !== input.reference)
    throw new AppError(
      502,
      'Payment provider returned an inconsistent reference',
      'PAYSTACK_ERROR',
    );
  return result.data;
}
export async function verify(reference: string) {
  return (
    await call(
      `/transaction/verify/${encodeURIComponent(reference)}`,
      verifiedSchema,
    )
  ).data;
}
