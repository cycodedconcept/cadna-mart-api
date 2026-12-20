import { enqueueTemplate as enqueueMail } from '@/modules/mail/mail.outbox.js';
import { sellerRecipients } from '@/modules/mail/mail.outbox.js';
import type { z } from 'zod';
import { prisma } from '@/lib/prisma.js';
import { AppError } from '@/lib/errors.js';
import * as s from '@/modules/seller/seller.schema.js';
import { transaction, lockSeller } from '@/modules/seller/seller.repository.js';
export const sellers = () =>
  prisma.seller.findMany({ orderBy: { name: 'asc' } });
export async function updateSeller(
  id: string,
  data: z.infer<typeof s.sellerBody>,
) {
  return transaction(async (tx) => {
    await lockSeller(tx, id);
    const previous = await tx.seller.findUnique({ where: { id } });
    if (!previous)
      throw new AppError(404, 'Seller not found', 'SELLER_NOT_FOUND');
    const seller = await tx.seller.update({ where: { id }, data });
    if (!data.active) {
      await tx.user.updateMany({
        where: { sellerId: id },
        data: { authVersion: { increment: 1 } },
      });
      await tx.session.deleteMany({ where: { user: { sellerId: id } } });
      await tx.sellerInvitation.deleteMany({ where: { sellerId: id } });
    }
    if (data.active && !previous.active)
      for (const recipient of await sellerRecipients(tx, id))
        await enqueueMail(tx, {
          kind: 'seller-activated',
          to: recipient.email,
          audience: 'seller',
        });
    return seller;
  });
}
export const categories = () =>
  prisma.category.findMany({
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, image: true, active: true },
  });
export const createCategory = (data: z.infer<typeof s.categoryBody>) =>
  prisma.category.create({
    data,
    select: { id: true, name: true, image: true, active: true },
  });
export async function updateCategory(
  id: string,
  data: z.infer<typeof s.categoryBody>,
) {
  return transaction(async (tx) => {
    if (!(await tx.category.updateMany({ where: { id }, data })).count)
      throw new AppError(404, 'Category not found', 'CATEGORY_NOT_FOUND');
    return tx.category.findUniqueOrThrow({
      where: { id },
      select: { id: true, name: true, image: true, active: true },
    });
  });
}
