import { mailWebhookPaths } from '@/modules/mail-webhooks/mail-webhooks.openapi.js';
import { sellerOrderPaths } from '@/modules/seller-orders/seller-orders.openapi.js';
import { refundPaths } from '@/modules/refunds/refunds.openapi.js';
import { z } from 'zod';
import { sellerPaths } from '@/modules/seller/seller.openapi.js';
import { sellerCookie } from '@/modules/seller/seller.session.js';
import { deliveryPaths } from '@/modules/delivery/delivery.openapi.js';
import { paymentPaths } from '@/modules/payments/payments.openapi.js';
import { orderPaths } from '@/modules/orders/orders.openapi.js';
import { cartPaths } from '@/modules/cart/cart.openapi.js';
import { cataloguePaths } from '@/modules/catalogue/catalogue.openapi.js';
import { authPaths } from '@/modules/auth/auth.openapi.js';
import { cookieName } from '@/modules/auth/auth.session.js';
import { healthSchema } from '@/modules/health/health.schema.js';
import { errorSchema } from '@/lib/errors.js';
import { version } from './version.js';
const json = (schema: z.ZodType) => ({
  'application/json': {
    schema: z.toJSONSchema(schema, { target: 'draft-2020-12' }),
  },
});
export const openapi = {
  openapi: '3.1.0',
  info: { title: 'CADNA Mart API', version },
  components: {
    securitySchemes: {
      sellerSession: { type: 'apiKey', in: 'cookie', name: sellerCookie() },
      customerSession: {
        type: 'apiKey',
        in: 'cookie',
        name: cookieName(false),
      },
      adminSession: { type: 'apiKey', in: 'cookie', name: cookieName(true) },
    },
  },
  paths: {
    ...mailWebhookPaths,
    ...authPaths,
    ...sellerPaths,
    ...sellerOrderPaths,
    ...cataloguePaths,
    ...cartPaths,
    ...orderPaths,
    ...paymentPaths,
    ...refundPaths,
    ...deliveryPaths,
    '/api/v1/health': {
      get: {
        tags: ['Health'],
        summary: 'API readiness and database connectivity',
        responses: {
          '200': { description: 'Ready', content: json(healthSchema) },
          '503': {
            description: 'Database unavailable',
            content: json(healthSchema),
          },
          '400': { description: 'Invalid input', content: json(errorSchema) },
          '429': { description: 'Rate limited', content: json(errorSchema) },
        },
      },
    },
  },
};
