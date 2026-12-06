import { Router } from 'express';
import { validate } from '@/middleware/validate.js';
import {
  authenticateSeller,
  sellerId,
} from '@/modules/seller/seller.session.js';
import * as s from './seller-orders.schema.js';
import * as service from './seller-orders.service.js';
export function sellerOrdersRouter() {
  const router = Router();
  router.use(
    ['/seller/orders', '/seller/earnings'],
    authenticateSeller,
    (_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    },
  );
  router.get('/seller/orders', validate(s.listInput), async (_req, res) =>
    res.json({
      success: true,
      data: await service.list(sellerId(res), res.locals.input.query),
    }),
  );
  router.get('/seller/orders/:id', validate(s.detailInput), async (_req, res) =>
    res.json({
      success: true,
      data: await service.detail(sellerId(res), res.locals.input.params.id),
    }),
  );
  router.get('/seller/earnings', validate(s.earningsInput), async (_req, res) =>
    res.json({
      success: true,
      data: await service.earnings(sellerId(res), res.locals.input.query),
    }),
  );
  return router;
}
