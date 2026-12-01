import { prisma } from '@/lib/prisma.js';
import { onboardedSellers, seedSellers } from '@/modules/delivery/sellers.js';
import { quoteBody } from '@/modules/cart/cart.schema.js';
import { destinationSchema } from '@/modules/delivery/delivery.schema.js';
// Controlled historical quote fixtures for checkout's independent stock/money/idempotency tests.
export const deliveryFee = 150000;
export const fixtureRules = {
  baseFare: 105000,
  perKm: 12500,
  perMinute: 4500,
  minimumFare: 150000,
  adjustmentFee: 50000,
  commissionBps: 1000,
  commissionMode: 'deduct' as const,
  adjustmentMode: 'once' as const,
  quoteValidityMinutes: 30,
};
export const fixtureSellerId = onboardedSellers[0].id;
export async function deliverySetup() {
  await seedSellers(prisma);
  await prisma.deliveryPricing.create({
    data: { id: 'default', rules: fixtureRules },
  });
}
export async function checkoutQuote(
  customerId: string,
  raw: Record<string, unknown>,
) {
  if (raw.deliveryQuoteId !== undefined) return raw;
  const items = quoteBody.shape.items.safeParse(raw.items);
  const customer = destinationSchema.safeParse(
    raw.customer && typeof raw.customer === 'object'
      ? Object.fromEntries(
          ['address', 'city', 'state'].map((key) => [
            key,
            (raw.customer as Record<string, unknown>)[key],
          ]),
        )
      : undefined,
  );
  if (!items.success || !items.data.length || !customer.success) return raw;
  // A fixed request key gets a stable quote ID, so duplicate requests still exercise idempotency.
  const request = await prisma.deliveryRequest.create({
    data: {
      customerId,
      items: items.data,
      destination: customer.data,
      version: 1,
      expiresAt: new Date(Date.now() + 3600000),
      quote: {
        pricingVersion: 1,
        rules: fixtureRules,
        deliveryFee,
        shipments: [
          {
            sellerId: fixtureSellerId,
            sellerName: 'MBZ MALL',
            pickupAddress: onboardedSellers[0].pickupAddress,
            pickupAt: new Date(Date.now() + 86400000).toISOString(),
            items: items.data,
            distanceMeters: 0,
            durationSeconds: 0,
            peak: false,
            toll: false,
            parking: false,
            feeLocation: 'none',
            baseFare: 105000,
            distanceFee: 0,
            timeFee: 0,
            minimumFare: 150000,
            adjustment: 0,
            fare: deliveryFee,
            commission: 15000,
            carrierAmount: 135000,
            deliveryFee,
          },
        ],
      },
    },
  });
  return { ...raw, deliveryQuoteId: request.id, deliveryQuoteVersion: 1 };
}
