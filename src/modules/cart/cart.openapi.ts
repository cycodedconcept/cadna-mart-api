import { z } from 'zod';
import { errorSchema } from '@/lib/errors.js';
import { quoteBody, quoteSchema } from './cart.schema.js';
const json = (schema: z.ZodType, io: 'input' | 'output' = 'output') => ({
  'application/json': {
    schema: z.toJSONSchema(schema, { target: 'draft-2020-12', io }),
  },
});
export const cartPaths = {
  '/api/v1/cart/quote': {
    post: {
      tags: ['Cart'],
      summary:
        'Calculate a guest cart quote in integer kobo; no stock reservation',
      security: [],
      description:
        'Up to 100 distinct products, 1–999 units each. Only default variants. Empty carts total zero. Unavailable lines fail the whole quote with indexed fieldErrors. Total is subtotal plus the 3% consumer service and protection fee. Seller-aware prices include MBZ markup; delivery requires a separate quote.',
      parameters: [
        {
          name: 'X-CADNA-Client',
          in: 'header',
          required: true,
          schema: z.toJSONSchema(z.literal('web')),
        },
      ],
      requestBody: { required: true, content: json(quoteBody, 'input') },
      responses: {
        200: {
          description: 'Current quote',
          content: json(
            z.object({ success: z.literal(true), data: quoteSchema }),
          ),
        },
        ...Object.fromEntries(
          [400, 403, 409, 413, 429, 500].map((status) => [
            status,
            { description: 'Request failed', content: json(errorSchema) },
          ]),
        ),
      },
    },
  },
};
