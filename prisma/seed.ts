import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import {
  seedSellers,
  seedDeliveryPricing,
} from '../src/modules/delivery/sellers.js';
const prisma = new PrismaClient();
try {
  await seedSellers(prisma);
  await seedDeliveryPricing(prisma);
  await prisma.setting.upsert({
    where: { key: 'store' },
    update: {},
    create: {
      key: 'store',
      value: { name: 'CADNA Mart', currency: 'NGN', timeZone: 'Africa/Lagos' },
    },
  });
} finally {
  await prisma.$disconnect();
}
