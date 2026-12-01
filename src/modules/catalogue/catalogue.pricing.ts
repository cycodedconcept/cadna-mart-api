import { addKobo, kobo } from '@/lib/money.js';
export const percentage = (amount: number, bps: number) =>
  kobo(Number((BigInt(kobo(amount)) * BigInt(bps) + 9999n) / 10000n));
export function productPricing(
  value: bigint,
  seller: { commissionBps: number; pricingMode: string } | null,
) {
  const base = kobo(Number(value));
  const commission = seller ? percentage(base, seller.commissionBps) : 0;
  return seller?.pricingMode === 'markup'
    ? { price: addKobo(base, commission), commission, sellerUnitAmount: base }
    : { price: base, commission, sellerUnitAmount: kobo(base - commission) };
}
export const serviceProtectionFee = (subtotal: number) =>
  percentage(subtotal, 300);
