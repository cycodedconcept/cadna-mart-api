import { it, expect } from 'vitest';
import { calculate } from '@/modules/delivery/delivery.pricing.js';
import type { Rules, Route } from '@/modules/delivery/delivery.schema.js';
const rules: Rules = {
  baseFare: 105000,
  perKm: 12500,
  perMinute: 4500,
  minimumFare: 150000,
  adjustmentFee: 50000,
  commissionBps: 1500,
  commissionMode: 'deduct',
  adjustmentMode: 'once',
  quoteValidityMinutes: 30,
};
const route: Route = {
  sellerId: 'c6d10000-0000-4000-8000-000000000002',
  distanceMeters: 10000,
  durationSeconds: 1200,
  pickupAt: '2026-11-30T12:00:00Z',
  toll: false,
  parking: false,
  feeLocation: 'none',
};
const seller = { code: 'csi-grocery' };
it('calculates integer-kobo distance/time and commission deducted from fare', () => {
  expect(calculate(route, rules, seller)).toMatchObject({
    distanceFee: 125000,
    timeFee: 90000,
    fare: 320000,
    commission: 48000,
    carrierAmount: 272000,
    deliveryFee: 320000,
  });
});
it('supports commission added to fare', () => {
  expect(
    calculate(route, { ...rules, commissionMode: 'add' }, seller),
  ).toMatchObject({
    commission: 48000,
    carrierAmount: 320000,
    deliveryFee: 368000,
  });
});
it('rounds fractional rate components and commission upward to whole kobo', () => {
  expect(
    calculate(
      { ...route, distanceMeters: 1, durationSeconds: 1 },
      { ...rules, minimumFare: 0, perMinute: 1 },
      seller,
    ),
  ).toMatchObject({
    distanceFee: 13,
    timeFee: 1,
    fare: 105014,
    commission: 15753,
  });
});
it('applies the minimum to the fare including adjustments', () => {
  expect(
    calculate(
      { ...route, distanceMeters: 0, durationSeconds: 0 },
      rules,
      seller,
    ).fare,
  ).toBe(150000);
  expect(
    calculate(
      {
        ...route,
        distanceMeters: 0,
        durationSeconds: 0,
        pickupAt: '2026-11-30T08:00:00Z',
      },
      rules,
      seller,
    ).fare,
  ).toBe(155000);
});
it.each([
  ['07:59', false],
  ['08:00', true],
  ['10:59', true],
  ['11:00', false],
  ['15:00', true],
  ['16:59', true],
  ['17:00', false],
] as const)('uses Lagos peak boundaries at UTC %s', (time, peak) => {
  expect(
    calculate({ ...route, pickupAt: `2026-11-30T${time}:00Z` }, rules, seller)
      .peak,
  ).toBe(peak);
});
it('supports one adjustment or an adjustment for every applicable category', () => {
  const r = {
    ...route,
    pickupAt: '2026-11-30T08:00:00Z',
    toll: true,
    parking: true,
    feeLocation: 'shopping_mall' as const,
  };
  expect(calculate(r, rules, seller).adjustment).toBe(50000);
  expect(
    calculate(r, { ...rules, adjustmentMode: 'per_category' }, seller)
      .adjustment,
  ).toBe(150000);
});
it.each([
  '2026-11-29T12:00:00Z',
  '2026-11-30T07:59:00Z',
  '2026-11-30T16:00:00Z',
  '2026-11-28T08:59:00Z',
  '2026-11-28T12:00:00Z',
])('rejects MBZ pickup outside opening hours %s', (pickupAt) => {
  expect(() =>
    calculate({ ...route, pickupAt }, rules, { code: 'mbz-mall' }),
  ).toThrow('outside opening hours');
});
it.each([
  '2026-11-30T08:00:00Z',
  '2026-11-30T15:59:00Z',
  '2026-11-28T09:00:00Z',
  '2026-11-28T11:59:00Z',
])('accepts MBZ pickup during opening hours %s', (pickupAt) => {
  expect(
    calculate({ ...route, pickupAt }, rules, { code: 'mbz-mall' }).deliveryFee,
  ).toBeGreaterThan(0);
});
it('rejects unsafe delivery money and respects zero/full commission settings', () => {
  expect(() =>
    calculate(route, { ...rules, perKm: Number.MAX_SAFE_INTEGER }, seller),
  ).toThrow('supported money');
  expect(
    calculate(route, { ...rules, commissionBps: 0 }, seller).commission,
  ).toBe(0);
  expect(
    calculate(route, { ...rules, commissionBps: 10000 }, seller).carrierAmount,
  ).toBe(0);
});
it('uses the approved ten percent delivery share and once-only adjustment defaults', async () => {
  const { defaultDeliveryRules } =
    await import('@/modules/delivery/sellers.js');
  const result = calculate(
    { ...route, toll: true, parking: true, feeLocation: 'shopping_mall' },
    defaultDeliveryRules,
    seller,
  );
  expect(result).toMatchObject({
    adjustment: 50000,
    fare: 370000,
    deliveryFee: 370000,
    commission: 37000,
    carrierAmount: 333000,
  });
});
