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
import * as s from '@/modules/seller/seller.schema.js';
import * as auth from '@/modules/seller/seller.auth.js';
import * as products from '@/modules/seller/seller.products.js';
import * as images from '@/modules/seller/seller.images.js';
import * as service from './management.service.js';
export function managementRouter() {
  const router = Router();
  router.use(
    [
      '/admin/seller-invitations',
      '/admin/sellers',
      '/admin/categories',
      '/admin/products',
      '/admin/product-images',
    ],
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
  router.post(
    '/admin/seller-invitations',
    ...write,
    validate(s.input(s.inviteBody)),
    async (_req, res) =>
      res.status(201).json({
        success: true,
        data: await auth.invite(res.locals.input.body),
      }),
  );
  router.get('/admin/sellers', validate(s.input()), async (_req, res) =>
    res.json({ success: true, data: await service.sellers() }),
  );
  router.put(
    '/admin/sellers/:id',
    ...write,
    validate(s.input(s.sellerBody, s.idParams)),
    async (_req, res) =>
      res.json({
        success: true,
        data: await service.updateSeller(
          res.locals.input.params.id,
          res.locals.input.body,
        ),
      }),
  );
  router.get('/admin/categories', validate(s.input()), async (_req, res) =>
    res.json({ success: true, data: await service.categories() }),
  );
  router.post(
    '/admin/categories',
    ...write,
    validate(s.input(s.categoryBody)),
    async (_req, res) =>
      res.status(201).json({
        success: true,
        data: await service.createCategory(res.locals.input.body),
      }),
  );
  router.put(
    '/admin/categories/:id',
    ...write,
    validate(s.input(s.categoryBody, s.idParams)),
    async (_req, res) =>
      res.json({
        success: true,
        data: await service.updateCategory(
          res.locals.input.params.id,
          res.locals.input.body,
        ),
      }),
  );
  router.get(
    '/admin/products',
    validate(s.input(undefined, undefined, s.productQuery)),
    async (_req, res) =>
      res.json({
        success: true,
        data: await products.list(res.locals.input.query),
      }),
  );
  router.get(
    '/admin/products/:id',
    validate(s.input(undefined, s.idParams)),
    async (_req, res) =>
      res.json({
        success: true,
        data: await products.read(res.locals.input.params.id),
      }),
  );
  router.post(
    '/admin/products/:id/review',
    ...write,
    validate(s.input(s.reviewBody, s.idParams)),
    async (_req, res) =>
      res.json({
        success: true,
        data: await products.review(
          res.locals.input.params.id,
          identity(res).user.id,
          res.locals.input.body,
        ),
      }),
  );
  router.get(
    '/admin/product-images/:id',
    validate(s.input(undefined, s.idParams)),
    async (_req, res) => {
      const bytes = await images.read(res.locals.input.params.id, 'admin');
      res.type('image/webp').send(bytes);
    },
  );
  return router;
}
