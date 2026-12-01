import { Router } from 'express';
import {
  authenticate,
  browserWrite,
  csrf,
  identity,
  requireRoles,
  adminRoles,
} from '@/modules/auth/auth.session.js';
import { validate } from '@/middleware/validate.js';
import * as s from './delivery.schema.js';
import * as service from './delivery.service.js';
import * as repository from './delivery.repository.js';
export function deliveryRouter() {
  const router = Router();
  const customer = [authenticate(false), requireRoles('CUSTOMER')];
  const write = [browserWrite, csrf];
  const ops = [requireRoles('SUPER_ADMIN', 'OPERATIONS_LEAD'), ...write];
  router.use(
    ['/delivery', '/admin/delivery', '/orders/:id/shipments'],
    (_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    },
  );
  router.post(
    '/delivery/requests',
    ...customer,
    ...write,
    validate(s.input(s.requestBody)),
    async (_req, res) => {
      res.status(201).json({
        success: true,
        data: await service.create(
          identity(res).user.id,
          res.locals.input.body,
        ),
      });
    },
  );
  router.get(
    '/delivery/requests/:id',
    ...customer,
    validate(s.input(undefined, s.idParams)),
    async (_req, res) => {
      res.json({
        success: true,
        data: await service.read(
          res.locals.input.params.id,
          identity(res).user.id,
        ),
      });
    },
  );
  router.get(
    '/orders/:id/shipments',
    ...customer,
    validate(s.input(undefined, s.idParams)),
    async (_req, res) => {
      res.json({
        success: true,
        data: await service.shipments(
          res.locals.input.params.id,
          identity(res).user.id,
        ),
      });
    },
  );
  router.use(
    '/admin/delivery',
    authenticate(true),
    requireRoles(...adminRoles),
  );
  router.get(
    '/admin/delivery/sellers',
    validate(s.input()),
    async (_req, res) => {
      res.json({ success: true, data: await repository.sellers() });
    },
  );
  router.get(
    '/admin/delivery/pricing',
    validate(s.input()),
    async (_req, res) => {
      res.json({ success: true, data: await service.pricing() });
    },
  );
  router.put(
    '/admin/delivery/pricing',
    ...ops,
    validate(s.input(s.pricingBody)),
    async (_req, res) => {
      res.json({
        success: true,
        data: await service.updatePricing(res.locals.input.body),
      });
    },
  );
  router.patch(
    '/admin/delivery/products/:id/seller',
    ...ops,
    validate(s.input(s.assignmentBody, s.idParams)),
    async (_req, res) => {
      res.json({
        success: true,
        data: await service.assign(
          res.locals.input.params.id,
          res.locals.input.body.sellerId,
        ),
      });
    },
  );
  router.get(
    '/admin/delivery/requests',
    validate(s.input(undefined, undefined, s.queueQuery)),
    async (_req, res) => {
      res.json({
        success: true,
        data: {
          requests: (await repository.queue(res.locals.input.query.page)).map(
            service.presentRequest,
          ),
          page: res.locals.input.query.page,
        },
      });
    },
  );
  router.post(
    '/admin/delivery/requests/:id/quote',
    ...ops,
    validate(s.input(s.quoteBodyInput, s.idParams)),
    async (_req, res) => {
      res.json({
        success: true,
        data: await service.issue(
          res.locals.input.params.id,
          res.locals.input.body,
        ),
      });
    },
  );
  router.get(
    '/admin/delivery/orders/:id/shipments',
    validate(s.input(undefined, s.idParams)),
    async (_req, res) => {
      res.json({
        success: true,
        data: await service.shipments(res.locals.input.params.id),
      });
    },
  );
  router.patch(
    '/admin/delivery/shipments/:id',
    ...ops,
    validate(s.input(s.shipmentBody, s.idParams)),
    async (_req, res) => {
      res.json({
        success: true,
        data: await service.updateShipment(
          res.locals.input.params.id,
          identity(res).user.id,
          res.locals.input.body,
        ),
      });
    },
  );
  return router;
}
