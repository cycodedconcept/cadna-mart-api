import { it, expect } from 'vitest';
import {
  productPricing,
  serviceProtectionFee,
} from '@/modules/catalogue/catalogue.pricing.js';
it('splits CSI included share and adds MBZ markup', () => {
  expect(
    productPricing(10000n, { commissionBps: 1000, pricingMode: 'included' }),
  ).toEqual({ price: 10000, commission: 1000, sellerUnitAmount: 9000 });
  expect(
    productPricing(10000n, { commissionBps: 1000, pricingMode: 'markup' }),
  ).toEqual({ price: 11000, commission: 1000, sellerUnitAmount: 10000 });
  expect(serviceProtectionFee(21000)).toBe(630);
});
it('rounds fees up in kobo and conserves seller and platform shares', () => {
  for (const pricingMode of ['included', 'markup']) {
    const result = productPricing(101n, { commissionBps: 1000, pricingMode });
    expect(result.commission).toBe(11);
    expect(result.sellerUnitAmount + result.commission).toBe(result.price);
  }
  expect(serviceProtectionFee(101)).toBe(4);
  expect(serviceProtectionFee(0)).toBe(0);
});
it('rejects markup beyond the safe money range', () => {
  expect(() =>
    productPricing(BigInt(Number.MAX_SAFE_INTEGER), {
      commissionBps: 1000,
      pricingMode: 'markup',
    }),
  ).toThrow(RangeError);
});
