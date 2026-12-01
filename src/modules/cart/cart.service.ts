import {
  productPricing,
  serviceProtectionFee,
} from '@/modules/catalogue/catalogue.pricing.js';
import { AppError } from '@/lib/errors.js';
import { addKobo, multiplyKobo } from '@/lib/money.js';
import { quoteProducts } from './cart.repository.js';
import type { CartLine } from './cart.schema.js';
export async function quote(lines: CartLine[]) {
  if (!lines.length)
    return { items: [], subtotal: 0, serviceProtectionFee: 0, total: 0 };
  const products = new Map(
    (await quoteProducts(lines.map((line) => line.productId))).map(
      (product) => [product.id.toLowerCase(), product],
    ),
  );
  const fieldErrors: Record<string, string[]> = {};
  lines.forEach((line, index) => {
    const product = products.get(line.productId);
    if (!product)
      fieldErrors[`body.items.${index}.productId`] = ['Product unavailable'];
    else if (product.stock < line.quantity)
      fieldErrors[`body.items.${index}.quantity`] = [
        `Only ${product.stock} available`,
      ];
  });
  if (Object.keys(fieldErrors).length)
    throw new AppError(
      409,
      'Cart contains unavailable items',
      'CART_UNAVAILABLE',
      fieldErrors,
    );
  try {
    const items = lines.map((line) => {
      const product = products.get(line.productId)!;
      const unitPrice = productPricing(product.price, product.seller).price;
      return {
        ...line,
        productId: product.id,
        name: product.name,
        image: product.images[0]?.url ?? null,
        unitPrice,
        total: multiplyKobo(unitPrice, line.quantity),
      };
    });
    const subtotal = addKobo(...items.map((item) => item.total));
    const fee = serviceProtectionFee(subtotal);
    return {
      items,
      subtotal,
      serviceProtectionFee: fee,
      total: addKobo(subtotal, fee),
    };
  } catch (error) {
    if (error instanceof RangeError)
      throw new AppError(
        400,
        'Cart total exceeds supported money range',
        'CART_TOTAL_TOO_LARGE',
      );
    throw error;
  }
}
