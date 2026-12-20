import { enqueueTemplate as enqueueMail } from '@/modules/mail/mail.outbox.js';
import { sellerRecipients } from '@/modules/mail/mail.outbox.js';
import { env } from '@/config/env.js';
import {
  productPricing,
  serviceProtectionFee,
} from '@/modules/catalogue/catalogue.pricing.js';
import { createHash, randomUUID } from 'node:crypto';
import {
  checkout as deliveryCheckout,
  presentShipment,
} from '@/modules/delivery/delivery.service.js';
import { lockRequest } from '@/modules/delivery/delivery.repository.js';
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
    paymentExpiresAt: order.paymentExpiresAt?.toISOString() ?? null,
    stockReleasedAt: order.stockReleasedAt?.toISOString() ?? null,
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
    deliveryFee: kobo(Number(order.deliveryFee)),
    serviceProtectionFee: kobo(Number(order.serviceProtectionFee)),
    shipments: order.shipments.map(presentShipment),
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
        await lockRequest(tx, input.deliveryQuoteId);
        // Lock catalogue rows and their categories before reading price/publication/stock.
        // Stable product ordering reduces deadlocks; bounded retries handle shared-category contention.
        for (const id of input.items.map((item) => item.productId).sort()) {
          await tx.$queryRaw(
            Prisma.sql`SELECT p.id FROM products p INNER JOIN categories c ON c.id = p.categoryId LEFT JOIN sellers s ON s.id = p.sellerId WHERE p.id = ${id} FOR UPDATE`,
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
              include: {
                seller: true,
                images: { orderBy: { position: 'asc' }, take: 1 },
              },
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
            const priced = productPricing(product.price, product.seller);
            const unitPrice = priced.price;
            return {
              ...line,
              position,
              productId: product.id,
              name: product.name,
              image: product.images[0]?.url ?? null,
              unitPrice: BigInt(unitPrice),
              sellerId: product.sellerId,
              sellerAmount: BigInt(
                multiplyKobo(priced.sellerUnitAmount, line.quantity),
              ),
              commission: BigInt(
                multiplyKobo(priced.commission, line.quantity),
              ),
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
        const delivery = await deliveryCheckout(
          tx,
          input.deliveryQuoteId,
          input.deliveryQuoteVersion,
          customerId,
          input.items,
          {
            address: input.customer.address,
            city: input.customer.city,
            state: input.customer.state,
          },
        );
        let total;
        let protectionFee;
        try {
          protectionFee = serviceProtectionFee(Number(subtotal));
          total = BigInt(
            addKobo(Number(subtotal), protectionFee, delivery.deliveryFee),
          );
        } catch {
          throw new AppError(
            400,
            'Order total exceeds supported money range',
            'ORDER_TOTAL_TOO_LARGE',
          );
        }
        const order = await tx.order.create({
          data: {
            customerId,
            paymentExpiresAt: new Date(
              Date.now() + env.ORDER_PAYMENT_WINDOW_MINUTES * 60000,
            ),
            idempotencyKey: key,
            requestHash: hash,
            reference: `CADNA-${randomUUID()}`,
            ...input.customer,
            subtotal,
            total,
            deliveryFee: BigInt(delivery.deliveryFee),
            serviceProtectionFee: BigInt(protectionFee),
            deliveryRequestId: input.deliveryQuoteId,
            shipments: {
              create: delivery.shipments.map((snapshot) => ({
                sellerId: snapshot.sellerId,
                snapshot,
              })),
            },
            items: { create: items },
          },
          include: repository.withItems,
        });
        for (const item of items) {
          const changed = await tx.product.updateMany({
            where: { id: item.productId, stock: { gte: item.quantity } },
            data: {
              stock: { decrement: item.quantity },
              version: { increment: 1 },
            },
          });
          if (changed.count !== 1)
            throw new AppError(
              409,
              'Order contains unavailable items',
              'ORDER_UNAVAILABLE',
            );
        }
        const owner = await tx.user.findFirstOrThrow({
          where: { id: customerId, role: 'CUSTOMER', active: true },
          select: { email: true },
        });
        await enqueueMail(tx, {
          kind: 'order-confirmed',
          to: owner.email,
          audience: 'customer',
          reference: order.reference,
        });
        for (const sellerId of new Set(
          items
            .map((item) => item.sellerId)
            .filter((id): id is string => id !== null),
        ))
          for (const recipient of await sellerRecipients(tx, sellerId))
            await enqueueMail(tx, {
              kind: 'seller-order',
              to: recipient.email,
              audience: 'seller',
              reference: order.reference,
            });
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
