import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import { env } from '@/config/env.js';
import { AppError } from '@/lib/errors.js';
import { config } from './paystack.js';
const hex = z.string().regex(/^[a-f0-9]{128}$/);
const modern = z
  .string()
  .max(8192)
  .transform((header, ctx) => {
    const timestamps: string[] = [];
    const signatures: string[] = [];
    for (const part of header.split(',')) {
      const at = part.indexOf('=');
      if (at < 0) continue;
      const key = part.slice(0, at).trim();
      const value = part.slice(at + 1).trim();
      if (key === 't') timestamps.push(value);
      if (key === 'v1') {
        const colon = value.indexOf(':');
        if (
          /^whk_[a-zA-Z0-9_-]+$/.test(value.slice(0, colon)) &&
          hex.safeParse(value.slice(colon + 1)).success
        )
          signatures.push(value.slice(colon + 1));
      }
    }
    const t = timestamps[0] ?? '';
    if (
      timestamps.length !== 1 ||
      !/^\d+$/.test(t) ||
      !Number.isSafeInteger(Number(t)) ||
      signatures.length === 0
    ) {
      ctx.addIssue({ code: 'custom', message: 'Invalid signature header' });
      return z.NEVER;
    }
    return { timestamp: Number(t), timestampText: t, signatures };
  });
const invalid = () =>
  new AppError(401, 'Invalid webhook signature', 'WEBHOOK_SIGNATURE_INVALID');
export const verifySignature: RequestHandler = (req, res, next) => {
  const { secret } = config();
  if (!Buffer.isBuffer(req.body)) throw invalid();
  const raw: Buffer = req.body;
  if (env.PAYSTACK_WEBHOOK_SECRET) {
    const parsed = z
      .object({ 'paystack-signature': modern })
      .safeParse(req.headers);
    if (!parsed.success) throw invalid();
    res.locals.input = { headers: parsed.data };
    const signature = res.locals.input.headers['paystack-signature'] as z.infer<
      typeof modern
    >;
    if (Math.abs(Math.floor(Date.now() / 1000) - signature.timestamp) > 300)
      throw invalid();
    const expected = createHmac('sha512', env.PAYSTACK_WEBHOOK_SECRET)
      .update(signature.timestampText + '.')
      .update(raw)
      .digest();
    if (
      !signature.signatures.some((value) =>
        timingSafeEqual(expected, Buffer.from(value, 'hex')),
      )
    )
      throw invalid();
  } else {
    const parsed = z
      .object({ 'x-paystack-signature': hex })
      .safeParse(req.headers);
    if (!parsed.success) throw invalid();
    res.locals.input = { headers: parsed.data };
    const expected = createHmac('sha512', secret).update(raw).digest();
    if (
      !timingSafeEqual(
        expected,
        Buffer.from(res.locals.input.headers['x-paystack-signature'], 'hex'),
      )
    )
      throw invalid();
  }
  try {
    req.body = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new AppError(400, 'Invalid JSON body', 'INVALID_JSON');
  }
  next();
};
