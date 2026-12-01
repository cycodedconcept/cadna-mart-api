import type { PrismaClient } from '@prisma/client';
// Source: user-supplied logistics document; CSI is Lagos-only per explicit instruction.
export const onboardedSellers = [
  {
    id: 'c6d10000-0000-4000-8000-000000000001',
    code: 'mbz-mall',
    commissionBps: 1000,
    pricingMode: 'markup',
    name: 'MBZ MALL',
    pickupAddress: '3 Bello Ikosi Ketu Lagos',
    city: 'Ketu',
    state: 'Lagos',
    instructions:
      'Open Monday–Friday 09:00–17:00, Saturday 10:00–13:00; closed Sunday. Stockpiling limited to two weeks. Demurrage after two weeks requires a separately agreed rate. Estimated delivery: Lagos 1–2 working days; outside Lagos 2–4 working days. Seller states no exchange/no return; disputes and statutory rights require separate review.',
  },
  {
    id: 'c6d10000-0000-4000-8000-000000000002',
    code: 'csi-grocery',
    commissionBps: 1000,
    pricingMode: 'included',
    name: 'CSI GROCERY',
    pickupAddress:
      '34 Doherty Street, Apongbon Market, Lagos Island, Lagos State',
    city: 'Lagos Island',
    state: 'Lagos',
    instructions:
      'Lagos pickup only. Eligible Lagos deliveries estimated same-day or next-day; nationwide delivery through designated logistics partners. Eligibility and availability must be confirmed by operations. Issue-reporting and return policy text is informational, not an automated restriction.',
  },
] as const;
export async function seedSellers(db: PrismaClient) {
  for (const seller of onboardedSellers)
    await db.seller.upsert({
      where: { code: seller.code },
      update: {},
      create: seller,
    });
}

export const defaultDeliveryRules = {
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
export async function seedDeliveryPricing(db: PrismaClient) {
  await db.deliveryPricing.upsert({
    where: { id: 'default' },
    update: {},
    create: { id: 'default', rules: defaultDeliveryRules },
  });
}
