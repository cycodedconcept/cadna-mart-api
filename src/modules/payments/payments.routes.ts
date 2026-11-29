import express, { Router } from 'express';
import { z } from 'zod';
import { env } from '@/config/env.js';
import { AppError } from '@/lib/errors.js';
import {
  authenticate,
  browserWrite,
  csrf,
  identity,
  requireRoles,
} from '@/modules/auth/auth.session.js';
import { validate } from '@/middleware/validate.js';
import { verifySignature } from './payments.webhook.js';
import * as schema from './payments.schema.js';
import * as service from './payments.service.js';
export function paymentsRouter() {
  const router = Router();
  const guard = [authenticate(false), requireRoles('CUSTOMER')];
  const path = '/orders/:id/payment';
  router.use(path, (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.post(
    path,
    browserWrite,
    ...guard,
    csrf,
    validate(schema.paymentInput),
    async (_req, res) => {
      res.json({
        success: true,
        data: await service.initialize(
          identity(res).user.id,
          res.locals.input.params.id,
        ),
      });
    },
  );
  router.get(
    path,
    ...guard,
    validate(schema.paymentInput),
    async (_req, res) => {
      res.json({
        success: true,
        data: await service.read(
          identity(res).user.id,
          res.locals.input.params.id,
        ),
      });
    },
  );
  router.post(
    `${path}/verify`,
    browserWrite,
    ...guard,
    csrf,
    validate(schema.paymentInput),
    async (_req, res) => {
      res.json({
        success: true,
        data: await service.verify(
          identity(res).user.id,
          res.locals.input.params.id,
        ),
      });
    },
  );
  return router;
}
export function paystackWebhookRouter() {
  const router = Router();
  router.post(
    '/webhooks/paystack',
    express.raw({
      type: 'application/json',
      limit: env.JSON_BODY_LIMIT,
      inflate: false,
    }),
    verifySignature,
    validate(
      z.object({
        body: schema.webhookEnvelope,
        query: z.strictObject({}),
        params: z.strictObject({}),
      }),
    ),
    async (_req, res) => {
      const envelope = res.locals.input.body as z.infer<
        typeof schema.webhookEnvelope
      >;
      if (envelope.event === 'charge.success') {
        const parsed = schema.webhookSuccess.safeParse(envelope);
        if (!parsed.success)
          throw new AppError(400, 'Invalid payment event', 'VALIDATION_ERROR');
        res.locals.input.body = parsed.data;
        await service.webhook(res.locals.input.body.data);
      }
      res.json({ success: true, data: { received: true } });
    },
  );
  return router;
}
