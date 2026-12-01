import { z } from 'zod';
export const cartLine = z.strictObject({
  productId: z.uuid().transform((id) => id.toLowerCase()),
  variantId: z.literal('default').default('default'),
  quantity: z.number().int().min(1).max(999),
});
export const quoteBody = z.strictObject({
  items: z
    .array(cartLine)
    .max(100)
    .superRefine((items, ctx) => {
      const seen = new Set<string>();
      items.forEach((item, index) => {
        if (seen.has(item.productId))
          ctx.addIssue({
            code: 'custom',
            path: [index, 'productId'],
            message: 'Duplicate product',
          });
        seen.add(item.productId);
      });
    }),
});
export const quoteInput = z.object({
  body: quoteBody,
  query: z.strictObject({}),
  params: z.strictObject({}),
});
export type CartLine = z.infer<typeof cartLine>;
const money = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const quoteSchema = z.object({
  items: z.array(
    z.object({
      productId: z.uuid(),
      variantId: z.literal('default'),
      name: z.string(),
      image: z.string().nullable(),
      quantity: z.number().int().positive(),
      unitPrice: money,
      total: money,
    }),
  ),
  subtotal: money,
  serviceProtectionFee: money,
  total: money,
});
