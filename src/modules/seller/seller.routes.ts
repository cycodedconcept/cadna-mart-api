import express, { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { AppError } from '@/lib/errors.js';
import { validate } from '@/middleware/validate.js';
import { browserWrite, csrf, identity } from '@/modules/auth/auth.session.js';
import * as authSchema from '@/modules/auth/auth.schema.js';
import * as authService from '@/modules/auth/auth.service.js';
import * as s from './seller.schema.js';
import * as session from './seller.session.js';
import * as auth from './seller.auth.js';
import * as products from './seller.products.js';
import * as images from './seller.images.js';
const write = [browserWrite, csrf];
export function sellerUploadRouter() {
  const router = Router();
  router.post(
    '/seller/images',
    session.authenticateSeller,
    ...write,
    validate(
      z.object({
        headers: z.object({
          'content-type': z.enum(['image/jpeg', 'image/png', 'image/webp']),
          'content-encoding': z.literal('identity').optional(),
        }),
      }),
    ),
    express.raw({ type: () => true, limit: '5mb', inflate: false }),
    validate(
      z.object({
        body: z
          .instanceof(Buffer)
          .refine((b) => b.length > 0, 'Image is required'),
        params: z.strictObject({}),
        query: z.strictObject({}),
        headers: z.object({
          'content-type': z.enum(['image/jpeg', 'image/png', 'image/webp']),
        }),
      }),
    ),
    async (_req, res) => {
      res
        .set('Cache-Control', 'no-store')
        .status(201)
        .json({
          success: true,
          data: await images.upload(
            session.sellerId(res),
            res.locals.input.body,
            res.locals.input.headers['content-type'],
          ),
        });
    },
  );
  return router;
}
export function sellerRouter() {
  const router = Router();
  router.use(
    '/seller',
    (_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    },
    browserWrite,
  );
  router.use(
    '/seller/auth',
    rateLimit({
      windowMs: 900000,
      limit: 50,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, _res, next) =>
        next(
          new AppError(
            429,
            'Too many authentication attempts',
            'AUTH_RATE_LIMITED',
          ),
        ),
    }),
  );
  router.post(
    '/seller/auth/accept-invitation',
    validate(s.input(s.acceptBody)),
    async (_req, res) => {
      res.status(201).json({
        success: true,
        data: await auth.accept(
          res.locals.input.body.token,
          res.locals.input.body.password,
        ),
      });
    },
  );
  router.post(
    '/seller/auth/login',
    validate(s.input(authSchema.loginBody)),
    async (_req, res) => {
      const { user, session: created } = await auth.login(
        res.locals.input.body.email,
        res.locals.input.body.password,
      );
      session.setCookie(res, created.raw, created.data.expiresAt);
      res.locals.identity = { user, session: created.data };
      res.json({ success: true, data: session.sessionOutput(res) });
    },
  );
  router.post(
    '/seller/auth/forgot-password',
    validate(s.input(authSchema.forgotBody)),
    async (_req, res) => {
      await authService.forgotPassword(res.locals.input.body.email, 'seller');
      res.status(202).json({
        success: true,
        data: {
          message:
            'If the account exists, password recovery instructions will be sent.',
        },
      });
    },
  );
  router.post(
    '/seller/auth/reset-password',
    validate(s.input(authSchema.resetBody)),
    async (_req, res) => {
      await authService.resetPassword(
        res.locals.input.body.token,
        res.locals.input.body.password,
        'seller',
      );
      session.clearCookie(res);
      res.json({
        success: true,
        data: { message: 'Password reset. Sign in again.' },
      });
    },
  );
  router.get(
    '/seller/auth/session',
    session.authenticateSeller,
    validate(s.input()),
    (_req, res) =>
      res.json({ success: true, data: session.sessionOutput(res) }),
  );
  router.post(
    '/seller/auth/logout',
    session.authenticateSeller,
    csrf,
    validate(s.input()),
    async (_req, res) => {
      await auth.revoke(identity(res).session.tokenHash);
      session.clearCookie(res);
      res.json({ success: true, data: { message: 'Signed out.' } });
    },
  );
  router.use(
    ['/seller/products', '/seller/images'],
    session.authenticateSeller,
  );
  router.get(
    '/seller/products',
    validate(s.input(undefined, undefined, s.productQuery)),
    async (_req, res) =>
      res.json({
        success: true,
        data: await products.list(
          res.locals.input.query,
          session.sellerId(res),
        ),
      }),
  );
  router.post(
    '/seller/products',
    csrf,
    validate(s.input(s.createBody)),
    async (_req, res) =>
      res.status(201).json({
        success: true,
        data: await products.create(
          session.sellerId(res),
          res.locals.input.body,
        ),
      }),
  );
  router.get(
    '/seller/products/:id',
    validate(s.input(undefined, s.idParams)),
    async (_req, res) =>
      res.json({
        success: true,
        data: await products.read(
          res.locals.input.params.id,
          session.sellerId(res),
        ),
      }),
  );
  router.put(
    '/seller/products/:id',
    csrf,
    validate(s.input(s.editBody, s.idParams)),
    async (_req, res) =>
      res.json({
        success: true,
        data: await products.edit(
          res.locals.input.params.id,
          session.sellerId(res),
          res.locals.input.body,
        ),
      }),
  );
  router.patch(
    '/seller/products/:id/stock',
    csrf,
    validate(s.input(s.stockBody, s.idParams)),
    async (_req, res) =>
      res.json({
        success: true,
        data: await products.stock(
          res.locals.input.params.id,
          session.sellerId(res),
          res.locals.input.body,
        ),
      }),
  );
  router.post(
    '/seller/products/:id/submit',
    csrf,
    validate(s.input(s.versionBody, s.idParams)),
    async (_req, res) =>
      res.json({
        success: true,
        data: await products.submit(
          res.locals.input.params.id,
          session.sellerId(res),
          res.locals.input.body.expectedVersion,
        ),
      }),
  );
  router.get(
    '/seller/images/:id',
    validate(s.input(undefined, s.idParams)),
    async (_req, res) => {
      const bytes = await images.read(res.locals.input.params.id, {
        sellerId: session.sellerId(res),
      });
      res.type('image/webp').send(bytes);
    },
  );
  router.delete(
    '/seller/images/:id',
    csrf,
    validate(s.input(undefined, s.idParams)),
    async (_req, res) =>
      res.json({
        success: true,
        data: await images.remove(
          res.locals.input.params.id,
          session.sellerId(res),
        ),
      }),
  );
  router.get(
    '/media/:id',
    validate(s.input(undefined, s.idParams)),
    async (_req, res) => {
      const bytes = await images.read(res.locals.input.params.id, 'public');
      res
        .set('Cache-Control', 'no-store')
        .set('Cross-Origin-Resource-Policy', 'cross-origin')
        .type('image/webp')
        .send(bytes);
    },
  );
  return router;
}
