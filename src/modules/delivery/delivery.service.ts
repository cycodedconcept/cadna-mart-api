import { Prisma, type Shipment } from '@prisma/client';
import { prisma } from '@/lib/prisma.js';
import { AppError } from '@/lib/errors.js';
import { productPricing } from '@/modules/catalogue/catalogue.pricing.js';
import { lockProduct, lockSeller } from '@/modules/seller/seller.repository.js';
import { addKobo } from '@/lib/money.js';
import { visible } from '@/modules/catalogue/catalogue.repository.js';
import { quoteBody } from '@/modules/cart/cart.schema.js';
import { calculate } from './delivery.pricing.js';
import * as repository from './delivery.repository.js';
import * as schema from './delivery.schema.js';
import type { z } from 'zod';
export function presentRequest(
  value: NonNullable<Awaited<ReturnType<typeof repository.request>>>,
) {
  return {
    id: value.id,
    customerId: value.customerId,
    items: quoteBody.shape.items.parse(value.items),
    destination: schema.destinationSchema.parse(value.destination),
    version: value.version,
    expiresAt: value.expiresAt?.toISOString() ?? null,
    createdAt: value.createdAt.toISOString(),
    orderId: value.order?.id ?? null,
    quote: value.quote === null ? null : schema.quoteSchema.parse(value.quote),
  };
}
export const presentShipment = (value: Shipment) => ({
  id: value.id,
  orderId: value.orderId,
  sellerId: value.sellerId,
  status: value.status,
  snapshot: schema.shipmentSnapshot.parse(value.snapshot),
  carrier: value.carrier,
  trackingReference: value.trackingReference,
  shippedAt: value.shippedAt?.toISOString() ?? null,
  deliveredAt: value.deliveredAt?.toISOString() ?? null,
});
async function products(
  tx: Prisma.TransactionClient,
  items: schema.DeliveryInput['items'],
) {
  const rows = await tx.product.findMany({
    where: { ...visible, id: { in: items.map((i) => i.productId) } },
    include: { seller: true },
  });
  const map = new Map(rows.map((row) => [row.id.toLowerCase(), row]));
  for (const item of items) {
    const product = map.get(item.productId);
    if (!product || product.stock < item.quantity)
      throw new AppError(
        409,
        'Items are unavailable',
        'DELIVERY_ITEMS_UNAVAILABLE',
      );
    if (!product.seller?.active)
      throw new AppError(
        409,
        'Product delivery seller is not configured',
        'DELIVERY_SELLER_UNAVAILABLE',
      );
  }
  return map;
}
export async function create(customerId: string, input: schema.DeliveryInput) {
  await repository.transaction((tx) => products(tx, input.items));
  return presentRequest(
    await repository.createRequest(customerId, input.items, input.destination),
  );
}
export async function read(id: string, customerId?: string) {
  const value = await repository.request(id, customerId);
  if (!value)
    throw new AppError(404, 'Delivery request not found', 'DELIVERY_NOT_FOUND');
  return presentRequest(value);
}
export async function pricing() {
  const value = await repository.pricing();
  if (!value)
    throw new AppError(
      503,
      'Delivery pricing is not configured',
      'DELIVERY_PRICING_UNAVAILABLE',
    );
  return {
    version: value.version,
    rules: schema.pricingRules.parse(value.rules),
  };
}
export async function updatePricing(input: z.infer<typeof schema.pricingBody>) {
  try {
    return await repository.transaction(async (tx) => {
      if (input.expectedVersion === 0) {
        const result = await tx.deliveryPricing.create({
          data: { id: 'default', rules: input.rules },
        });
        return { version: result.version, rules: input.rules };
      }
      const changed = await tx.deliveryPricing.updateMany({
        where: { id: 'default', version: input.expectedVersion },
        data: { version: { increment: 1 }, rules: input.rules },
      });
      if (!changed.count)
        throw new AppError(
          409,
          'Pricing version changed; refresh before editing',
          'PRICING_CONFLICT',
        );
      return { version: input.expectedVersion + 1, rules: input.rules };
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new AppError(409, 'Pricing already exists', 'PRICING_CONFLICT');
    throw error;
  }
}
export async function assign(productId: string, sellerId: string) {
  return repository.transaction(async (tx) => {
    await lockProduct(tx, productId);
    const product = await tx.product.findUnique({ where: { id: productId } });
    if (!product)
      throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');
    await lockSeller(tx, sellerId);
    const seller = await tx.seller.findFirst({
      where: { id: sellerId, active: true },
    });
    if (!seller)
      throw new AppError(404, 'Seller not found', 'SELLER_NOT_FOUND');
    if (product.sellerId === sellerId) return { productId, sellerId };
    try {
      productPricing(product.price, seller);
      productPricing(product.originalPrice, seller);
    } catch {
      throw new AppError(
        400,
        'Consumer price exceeds supported amount',
        'INVALID_PRICE',
      );
    }
    const changed = await tx.product.updateMany({
      where: { id: productId },
      data: {
        sellerId,
        published: false,
        reviewStatus: 'draft',
        reviewNote: null,
        reviewedAt: null,
        reviewedBy: null,
        version: { increment: 1 },
      },
    });
    if (!changed.count)
      throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');
    return { productId, sellerId };
  });
}
export async function issue(
  id: string,
  input: z.infer<typeof schema.quoteBodyInput>,
) {
  await repository.transaction(async (tx) => {
    await repository.lockRequest(tx, id);
    const request = await tx.deliveryRequest.findUnique({
      where: { id },
      include: { order: true },
    });
    if (!request)
      throw new AppError(
        404,
        'Delivery request not found',
        'DELIVERY_NOT_FOUND',
      );
    if (request.order)
      throw new AppError(
        409,
        'Delivery quote has already been used',
        'DELIVERY_QUOTE_USED',
      );
    const items = quoteBody.shape.items.parse(request.items);
    const map = await products(tx, items);
    const config = await tx.deliveryPricing.findUnique({
      where: { id: 'default' },
    });
    if (!config)
      throw new AppError(
        503,
        'Delivery pricing is not configured',
        'DELIVERY_PRICING_UNAVAILABLE',
      );
    const rules = schema.pricingRules.parse(config.rules);
    const sellerIds = new Set([...map.values()].map((p) => p.sellerId!));
    if (
      new Set(input.routes.map((r) => r.sellerId)).size !==
        input.routes.length ||
      input.routes.length !== sellerIds.size ||
      input.routes.some((r) => !sellerIds.has(r.sellerId))
    )
      throw new AppError(
        400,
        'Provide exactly one route per seller',
        'DELIVERY_ROUTES_INVALID',
      );
    const shipments = input.routes
      .map((route) => {
        if (new Date(route.pickupAt) <= new Date())
          throw new AppError(
            400,
            'Pickup must be in the future',
            'PICKUP_IN_PAST',
          );
        const sellerItems = items.filter(
          (i) => map.get(i.productId)!.sellerId === route.sellerId,
        );
        const seller = map.get(sellerItems[0]!.productId)!.seller!;
        return {
          ...route,
          sellerName: seller.name,
          pickupAddress: seller.pickupAddress,
          items: sellerItems,
          ...calculate(route, rules, seller),
        };
      })
      .sort((a, b) => a.sellerId.localeCompare(b.sellerId));
    let deliveryFee;
    try {
      deliveryFee = addKobo(...shipments.map((s) => s.deliveryFee));
    } catch {
      throw new AppError(
        400,
        'Delivery amount exceeds supported money range',
        'DELIVERY_TOTAL_TOO_LARGE',
      );
    }
    const expiresAt = new Date(
      Math.min(
        Date.now() + rules.quoteValidityMinutes * 60000,
        ...shipments.map((s) => new Date(s.pickupAt).getTime()),
      ),
    );
    await tx.deliveryRequest.update({
      where: { id },
      data: {
        quote: {
          pricingVersion: config.version,
          rules,
          deliveryFee,
          shipments,
        },
        version: { increment: 1 },
        expiresAt,
      },
    });
  });
  return read(id);
}
// Called inside checkout's transaction, after product locks. Never trust client prices or quote contents.
export async function checkout(
  tx: Prisma.TransactionClient,
  id: string,
  version: number,
  customerId: string,
  items: schema.DeliveryInput['items'],
  destination: z.infer<typeof schema.destinationSchema>,
) {
  const request = await tx.deliveryRequest.findUnique({
    where: { id },
    include: { order: true },
  });
  if (!request || request.customerId !== customerId)
    throw new AppError(404, 'Delivery quote not found', 'DELIVERY_NOT_FOUND');
  if (
    request.order ||
    request.version !== version ||
    !request.expiresAt ||
    request.expiresAt <= new Date() ||
    !request.quote
  )
    throw new AppError(
      409,
      'Delivery quote is expired, replaced, unpriced or already used',
      'DELIVERY_QUOTE_INVALID',
    );
  if (
    JSON.stringify(quoteBody.shape.items.parse(request.items)) !==
      JSON.stringify(items) ||
    JSON.stringify(schema.destinationSchema.parse(request.destination)) !==
      JSON.stringify(destination)
  )
    throw new AppError(
      409,
      'Delivery quote does not match checkout',
      'DELIVERY_QUOTE_MISMATCH',
    );
  const quote = schema.quoteSchema.parse(request.quote);
  const map = await products(tx, items);
  const quoted = new Map(
    quote.shipments.flatMap((s) =>
      s.items.map((i) => [i.productId, s.sellerId] as const),
    ),
  );
  if (
    items.some(
      (i) => map.get(i.productId)!.sellerId !== quoted.get(i.productId),
    )
  )
    throw new AppError(
      409,
      'Product seller changed; request a new quote',
      'DELIVERY_QUOTE_MISMATCH',
    );
  return quote;
}
export async function shipments(id: string, customerId?: string) {
  const order = await repository.ownedShipments(id, customerId);
  if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
  return order.shipments.map(presentShipment);
}
export async function updateShipment(
  id: string,
  actorId: string,
  input: z.infer<typeof schema.shipmentBody>,
) {
  const initial = await prisma.shipment.findUnique({ where: { id } });
  if (!initial)
    throw new AppError(404, 'Shipment not found', 'SHIPMENT_NOT_FOUND');
  return repository.transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM orders WHERE id = ${initial.orderId} FOR UPDATE`,
    );
    const order = await tx.order.findUniqueOrThrow({
      where: { id: initial.orderId },
    });
    const shipment = await tx.shipment.findUniqueOrThrow({ where: { id } });
    if (
      order.paymentStatus !== 'paid' ||
      !['processing', 'shipped', 'delivered'].includes(order.status)
    )
      throw new AppError(
        409,
        'Only paid active orders can be fulfilled',
        'ORDER_NOT_FULFILLABLE',
      );
    if (shipment.status === input.status) {
      if (
        (input.carrier && input.carrier !== shipment.carrier) ||
        (input.trackingReference &&
          input.trackingReference !== shipment.trackingReference)
      )
        throw new AppError(
          409,
          'Shipment details conflict with the saved transition',
          'SHIPMENT_CONFLICT',
        );
      return presentShipment(shipment);
    }
    if (
      (input.status === 'shipped' && shipment.status !== 'pending') ||
      (input.status === 'delivered' && shipment.status !== 'shipped')
    )
      throw new AppError(
        409,
        'Invalid shipment status transition',
        'SHIPMENT_TRANSITION_INVALID',
      );
    if (
      input.status === 'shipped' &&
      (!input.carrier || !input.trackingReference)
    )
      throw new AppError(
        400,
        'Carrier and tracking reference are required',
        'VALIDATION_ERROR',
      );
    if (
      input.status === 'delivered' &&
      ((input.carrier && input.carrier !== shipment.carrier) ||
        (input.trackingReference &&
          input.trackingReference !== shipment.trackingReference))
    )
      throw new AppError(
        409,
        'Shipment details cannot change on delivery',
        'SHIPMENT_CONFLICT',
      );
    const updated = await tx.shipment.update({
      where: { id },
      data: {
        status: input.status,
        updatedBy: actorId,
        ...(input.status === 'shipped'
          ? {
              carrier: input.carrier!,
              trackingReference: input.trackingReference!,
              shippedAt: new Date(),
            }
          : { deliveredAt: new Date() }),
      },
    });
    const all = await tx.shipment.findMany({ where: { orderId: order.id } });
    const status = all.every((s) => s.status === 'delivered')
      ? 'delivered'
      : all.every((s) => s.status !== 'pending')
        ? 'shipped'
        : 'processing';
    await tx.order.update({ where: { id: order.id }, data: { status } });
    return presentShipment(updated);
  });
}
