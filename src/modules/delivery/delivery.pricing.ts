import type { Seller } from '@prisma/client';
import { AppError } from '@/lib/errors.js';
import { kobo } from '@/lib/money.js';
import type { Rules, Route } from './delivery.schema.js';
const ceil = (value: bigint, divisor: bigint) =>
  (value + divisor - 1n) / divisor;
export function calculate(
  route: Route,
  rules: Rules,
  seller: Pick<Seller, 'code'>,
) {
  const date = new Date(route.pickupAt);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  const minute = Number(part('hour')) * 60 + Number(part('minute'));
  const day = part('weekday');
  if (
    seller.code === 'mbz-mall' &&
    (day === 'Sun' ||
      (day === 'Sat'
        ? minute < 600 || minute >= 780
        : minute < 540 || minute >= 1020))
  )
    throw new AppError(
      409,
      'MBZ pickup is outside opening hours',
      'PICKUP_CLOSED',
    );
  const peak =
    (minute >= 540 && minute < 720) || (minute >= 960 && minute < 1080);
  try {
    const distanceFee = ceil(
      BigInt(route.distanceMeters) * BigInt(rules.perKm),
      1000n,
    );
    const timeFee = ceil(
      BigInt(route.durationSeconds) * BigInt(rules.perMinute),
      60n,
    );
    const raw = BigInt(rules.baseFare) + distanceFee + timeFee;
    const categories =
      Number(peak) + Number(route.toll) + Number(route.parking);
    const adjustment =
      BigInt(rules.adjustmentFee) *
      BigInt(
        rules.adjustmentMode === 'once' ? Number(categories > 0) : categories,
      );
    const adjusted = raw + adjustment;
    const fare =
      adjusted > BigInt(rules.minimumFare)
        ? adjusted
        : BigInt(rules.minimumFare);
    const commission = ceil(fare * BigInt(rules.commissionBps), 10000n);
    return {
      peak,
      baseFare: rules.baseFare,
      distanceFee: kobo(Number(distanceFee)),
      timeFee: kobo(Number(timeFee)),
      minimumFare: rules.minimumFare,
      adjustment: kobo(Number(adjustment)),
      fare: kobo(Number(fare)),
      commission: kobo(Number(commission)),
      carrierAmount: kobo(
        Number(rules.commissionMode === 'deduct' ? fare - commission : fare),
      ),
      deliveryFee: kobo(
        Number(rules.commissionMode === 'add' ? fare + commission : fare),
      ),
    };
  } catch (error) {
    if (error instanceof RangeError)
      throw new AppError(
        400,
        'Delivery amount exceeds supported money range',
        'DELIVERY_TOTAL_TOO_LARGE',
      );
    throw error;
  }
}
