import { Router } from 'express';
import {
  authenticate,
  requireRoles,
  adminRoles,
  browserWrite,
  csrf,
  identity,
} from '@/modules/auth/auth.session.js';
import { validate } from '@/middleware/validate.js';
import * as s from './refunds.schema.js';
import * as service from './refunds.service.js';
export function refundsRouter() {
  const router = Router();
  router.use(
    '/admin/payments',
    authenticate(true),
    requireRoles(...adminRoles),
    (_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    },
  );
  const write = [
    requireRoles('SUPER_ADMIN', 'OPERATIONS_LEAD'),
    browserWrite,
    csrf,
  ];
  router.get('/admin/payments', validate(s.listInput), async (_req, res) =>
    res.json({
      success: true,
      data: await service.list(res.locals.input.query),
    }),
  );
  router.get(
    '/admin/payments/:id',
    validate(s.detailInput),
    async (_req, res) =>
      res.json({
        success: true,
        data: await service.detail(res.locals.input.params.id),
      }),
  );
  router.post(
    '/admin/payments/:id/refund',
    ...write,
    validate(s.refundInput),
    async (_req, res) =>
      res.json({
        success: true,
        data: await service.initiate(
          res.locals.input.params.id,
          identity(res).user.id,
          res.locals.input.headers['idempotency-key'],
          res.locals.input.body.reason,
        ),
      }),
  );
  router.post(
    '/admin/payments/:id/refund/verify',
    ...write,
    validate(s.detailInput),
    async (_req, res) =>
      res.json({
        success: true,
        data: await service.verify(
          res.locals.input.params.id,
          identity(res).user.id,
        ),
      }),
  );
  return router;
}
