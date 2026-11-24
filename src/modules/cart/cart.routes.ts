import { Router } from 'express';
import { validate } from '@/middleware/validate.js';
import { browserWrite } from '@/modules/auth/auth.session.js';
import { quoteInput } from './cart.schema.js';
import { quote } from './cart.service.js';
export function cartRouter() {
  const router = Router();
  router.post(
    '/cart/quote',
    browserWrite,
    validate(quoteInput),
    async (_req, res) => {
      res.set('Cache-Control', 'no-store');
      res.json({
        success: true,
        data: await quote(res.locals.input.body.items),
      });
    },
  );
  return router;
}
