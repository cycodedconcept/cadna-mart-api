import express, { Router } from 'express';
import { createHash } from 'node:crypto';
import { Webhook } from 'svix';
import { env } from '@/config/env.js';
import { AppError } from '@/lib/errors.js';
import { logger } from '@/lib/logger.js';
import { webhookHeaders, webhookEvent } from './mail-webhooks.schema.js';
import { persistEvent } from './mail-webhooks.service.js';

const path = '/webhooks/resend';
export function resendWebhookRouter() {
  const router = Router({ caseSensitive: true, strict: true });
  router.all(path, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!env.RESEND_WEBHOOK_ENABLED)
      throw new AppError(404, 'Route not found', 'NOT_FOUND');
    if (req.method !== 'POST') {
      res.set('Allow', 'POST');
      throw new AppError(405, 'Method not allowed', 'METHOD_NOT_ALLOWED');
    }
    if (
      !req.is('application/json') ||
      (req.headers['content-encoding'] &&
        req.headers['content-encoding'] !== 'identity')
    )
      throw new AppError(
        415,
        'JSON without content encoding required',
        'WEBHOOK_MEDIA_TYPE',
      );
    next();
  });
  router.post(
    path,
    express.raw({ type: 'application/json', limit: '64kb', inflate: false }),
    async (req, res) => {
      const headers = webhookHeaders.safeParse(req.headers);
      const repeated = ['svix-id', 'svix-timestamp', 'svix-signature'].some(
        (name) =>
          req.rawHeaders.filter(
            (v, i) => i % 2 === 0 && v.toLowerCase() === name,
          ).length !== 1,
      );
      try {
        if (!headers.success || repeated || !Buffer.isBuffer(req.body))
          throw new Error();
        new Webhook(env.RESEND_WEBHOOK_SECRET!).verify(req.body, headers.data);
      } catch {
        logger.warn(
          { code: 'WEBHOOK_AUTH_REJECTED' },
          'Email webhook rejected',
        );
        throw new AppError(
          401,
          'Invalid webhook authentication',
          'WEBHOOK_AUTH_REJECTED',
        );
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(
          new TextDecoder('utf-8', { fatal: true }).decode(req.body),
        );
      } catch {
        logger.warn({ code: 'WEBHOOK_MALFORMED' }, 'Email webhook rejected');
        throw new AppError(400, 'Invalid webhook payload', 'WEBHOOK_MALFORMED');
      }
      const event = webhookEvent.safeParse(parsed);
      if (!event.success) {
        logger.warn({ code: 'WEBHOOK_MALFORMED' }, 'Email webhook rejected');
        throw new AppError(
          400,
          'Unsupported or invalid webhook payload',
          'WEBHOOK_MALFORMED',
        );
      }
      res.locals.input = event.data;
      try {
        const outcome = await persistEvent(
          headers.data!['svix-id'],
          createHash('sha256').update(req.body).digest('hex'),
          res.locals.input,
        );
        logger.info(
          {
            code: outcome.duplicate ? 'WEBHOOK_DUPLICATE' : 'WEBHOOK_ACCEPTED',
            matched: outcome.matched,
            eventType: event.data.type,
          },
          'Email webhook persisted',
        );
        res.status(200).json({ success: true });
      } catch (error) {
        if (error instanceof AppError) {
          logger.warn({ code: error.code }, 'Email webhook conflict');
          throw error;
        }
        logger.error(
          { code: 'WEBHOOK_PERSIST_FAILED' },
          'Email webhook processing failed',
        );
        res.set('Retry-After', '30');
        throw new AppError(
          503,
          'Webhook processing unavailable',
          'WEBHOOK_UNAVAILABLE',
        );
      }
    },
  );
  return router;
}
