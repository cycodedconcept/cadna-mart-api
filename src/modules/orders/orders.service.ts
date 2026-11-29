import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { AppError } from '@/lib/errors.js';
import { addKobo, kobo, multiplyKobo } from '@/lib/money.js';
import { visible } from '@/modules/catalogue/catalogue.repository.js';
import * as repository from './orders.repository.js';
import { PAGE_SIZE, type CreateOrder } from './orders.schema.js';
export function present(order: repository.StoredOrder) {
  const {
    id,
    customerId,
    reference,
    status,
    paymentStatus,
    paidAt,
    createdAt,
    fullName,
    email,
    phone,
    address,
    city,
    state,
    instructions,
  } = order;
  return {
    id,
    customerId,
    reference,
    status,
    createdAt: createdAt.toISOString(),
    paymentStatus,
    paidAt: paidAt?.toISOString() ?? null,
    customer: { fullName, email, phone, address, city, state, instructions },
    delivery: { address, city, state },
    items: order.items.map(
      ({ productId, variantId, name, image, quantity, unitPrice, total }) => ({
        productId,
        variantId,
        name,
        image,
        quantity,
        unitPrice: kobo(Number(unitPrice)),
        total: kobo(Number(total)),
      }),
    ),
    subtotal: kobo(Number(order.subtotal)),
    total: kobo(Number(order.total)),
  };
}
function replay(order: repository.StoredOrder, hash: string) {
  if (order.requestHash !== hash)
    throw new AppError(
      409,
      'Idempotency key was used for a different request',
      'IDEMPOTENCY_CONFLICT',
    );
  return { order: present(order), created: false };
}
export async function create(
  customerId: string,
  key: string,
  input: CreateOrder,
) {
  // Hash parsed input: defaults and normalized strings have stable semantics; line order is significant.
  const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await repository.orderTransaction(async (tx) => {
        const where = {
          customerId_idempotencyKey: { customerId, idempotencyKey: key },
        };
        const existing = await tx.order.findUnique({
          where,
          include: repository.withItems,
        });
        if (existing) return replay(existing, hash);
        // Lock catalogue rows and their categories before reading price/publication/stock.
        // Stable product ordering reduces deadlocks; bounded retries handle shared-category contention.
        for (const id of input.items.map((item) => item.productId).sort()) {
          await tx.$queryRaw(
            Prisma.sql`SELECT p.id FROM products p INNER JOIN categories c ON c.id = p.categoryId WHERE p.id = ${id} FOR UPDATE`,
          );
        }
        // A concurrent identical request may have committed while we waited for its product locks.
        const committed = await tx.order.findUnique({
          where,
          include: repository.withItems,
        });
        if (committed) return replay(committed, hash);
        const products = new Map(
          (
            await tx.product.findMany({
              where: {
                ...visible,
                id: { in: input.items.map((item) => item.productId) },
              },
              include: { images: { orderBy: { position: 'asc' }, take: 1 } },
            })
          ).map((product) => [product.id.toLowerCase(), product]),
        );
        const fieldErrors: Record<string, string[]> = {};
        input.items.forEach((line, index) => {
          const product = products.get(line.productId);
          if (!product)
            fieldErrors[`body.items.${index}.productId`] = [
              'Product unavailable',
            ];
          else if (product.stock < line.quantity)
            fieldErrors[`body.items.${index}.quantity`] = [
              `Only ${product.stock} available`,
            ];
        });
        if (Object.keys(fieldErrors).length)
          throw new AppError(
            409,
            'Order contains unavailable items',
            'ORDER_UNAVAILABLE',
            fieldErrors,
          );
        let items;
        let subtotal;
        try {
          items = input.items.map((line, position) => {
            const product = products.get(line.productId)!;
            const unitPrice = kobo(Number(product.price));
            return {
              ...line,
              position,
              productId: product.id,
              name: product.name,
              image: product.images[0]?.url ?? null,
              unitPrice: BigInt(unitPrice),
              total: BigInt(multiplyKobo(unitPrice, line.quantity)),
            };
          });
          subtotal = BigInt(
            addKobo(...items.map((item) => Number(item.total))),
          );
        } catch (error) {
          if (error instanceof RangeError)
            throw new AppError(
              400,
              'Order total exceeds supported money range',
              'ORDER_TOTAL_TOO_LARGE',
            );
          throw error;
        }
        const order = await tx.order.create({
          data: {
            customerId,
            idempotencyKey: key,
            requestHash: hash,
            reference: `CADNA-${randomUUID()}`,
            ...input.customer,
            subtotal,
            total: subtotal,
            items: { create: items },
          },
          include: repository.withItems,
        });
        for (const item of items) {
          const changed = await tx.product.updateMany({
            where: { id: item.productId, stock: { gte: item.quantity } },
            data: { stock: { decrement: item.quantity } },
          });
          if (changed.count !== 1)
            throw new AppError(
              409,
              'Order contains unavailable items',
              'ORDER_UNAVAILABLE',
            );
        }
        return { order: present(order), created: true };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        // A unique-key race rolls back the entire losing transaction, including stock changes.
        if (error.code === 'P2002') {
          const existing = await repository.findByKey(customerId, key);
          if (existing) return replay(existing, hash);
        }
        if (
          error.code === 'P2034' ||
          (error.code === 'P2010' && String(error.meta?.code) === '1213')
        ) {
          if (attempt < 2) continue;
          throw new AppError(
            409,
            'Checkout is busy; retry with the same idempotency key',
            'CHECKOUT_RETRY',
          );
        }
      }
      throw error;
    }
  }
  throw new Error('Unreachable checkout retry state');
}
export async function detail(customerId: string, id: string) {
  const order = await repository.findOwned(customerId, id);
  if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
  return present(order);
}
export async function list(customerId: string, page: number) {
  const result = await repository.listOwned(customerId, page, PAGE_SIZE);
  return { ...result, orders: result.orders.map(present) };
}
