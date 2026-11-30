import { Router } from 'express';
import {
  authenticate,
  browserWrite,
  csrf,
  identity,
  requireRoles,
} from '@/modules/auth/auth.session.js';
import { validate } from '@/middleware/validate.js';
import * as schema from './orders.schema.js';
import * as service from './orders.service.js';
export function ordersRouter() {
  const router = Router();
  router.use(
    '/orders',
    (_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    },
    browserWrite,
    authenticate(false),
    requireRoles('CUSTOMER'),
  );
  router.post(
    '/orders',
    csrf,
    validate(schema.createInput),
    async (_req, res) => {
      const input = res.locals.input;
      const result = await service.create(
        identity(res).user.id,
        input.headers['idempotency-key'],
        input.body,
      );
      res
        .status(result.created ? 201 : 200)
        .json({ success: true, data: result.order });
    },
  );
  router.get('/orders', validate(schema.listInput), async (_req, res) => {
    res.json({
      success: true,
      data: await service.list(
        identity(res).user.id,
        res.locals.input.query.page,
      ),
    });
  });
  router.get('/orders/:id', validate(schema.detailInput), async (_req, res) => {
    res.json({
      success: true,
      data: await service.detail(
        identity(res).user.id,
        res.locals.input.params.id,
      ),
    });
  });
  return router;
}
