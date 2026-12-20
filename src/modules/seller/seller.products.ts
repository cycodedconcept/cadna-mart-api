import { enqueueTemplate as enqueueMail } from '@/modules/mail/mail.outbox.js';
import { sellerRecipients } from '@/modules/mail/mail.outbox.js';
import { Prisma, type ProductReviewStatus } from '@prisma/client';
import type { z } from 'zod';
import { AppError } from '@/lib/errors.js';
import { productPricing } from '@/modules/catalogue/catalogue.pricing.js';
import * as s from './seller.schema.js';
import * as repository from './seller.repository.js';
const missing = () =>
  new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');
export function present(p: repository.ProductRecord) {
  return {
    id: p.id,
    sellerId: p.sellerId,
    name: p.name,
    categoryId: p.categoryId,
    price: Number(p.price),
    originalPrice: Number(p.originalPrice),
    consumerPrice: productPricing(p.price, p.seller).price,
    stock: p.stock,
    description: p.description,
    reviewStatus: p.reviewStatus,
    published: p.published,
    version: p.version,
    reviewNote: p.reviewNote,
    images: p.images.map((i) => ({ id: i.uploadId, url: i.url })),
    specifications: Object.fromEntries(
      p.specifications.map((v) => [v.name, v.value]),
    ),
  };
}
export async function read(id: string, sellerId?: string) {
  const p = await repository.product(id, sellerId);
  if (!p) throw missing();
  return present(p);
}
export async function list(
  query: z.infer<typeof s.productQuery>,
  sellerId?: string,
) {
  const result = await repository.list(
    {
      ...(sellerId ? { sellerId } : {}),
      ...(query.status ? { reviewStatus: query.status } : {}),
    },
    query.page,
  );
  return { ...result, items: result.items.map(present) };
}
async function activeSeller(tx: Prisma.TransactionClient, id: string) {
  await repository.lockSeller(tx, id);
  const seller = await tx.seller.findFirst({ where: { id, active: true } });
  if (!seller) throw new AppError(403, 'Seller access denied', 'FORBIDDEN');
  return seller;
}
type Fields = z.infer<typeof s.editBody> | z.infer<typeof s.createBody>;
async function validateContent(
  tx: Prisma.TransactionClient,
  sellerId: string,
  data: Fields,
) {
  const seller = await activeSeller(tx, sellerId);
  if (
    !(await tx.category.findFirst({
      where: { id: data.categoryId, active: true },
    }))
  )
    throw new AppError(400, 'Select an active category', 'INVALID_CATEGORY');
  const count = await tx.sellerImage.count({
    where: { id: { in: data.imageIds }, sellerId },
  });
  if (count !== data.imageIds.length)
    throw new AppError(
      400,
      'Images must belong to this seller',
      'INVALID_IMAGES',
    );
  try {
    productPricing(BigInt(data.price), seller);
    productPricing(BigInt(data.originalPrice), seller);
  } catch {
    throw new AppError(
      400,
      'Consumer price exceeds supported amount',
      'INVALID_PRICE',
    );
  }
}
const content = (data: Fields) => ({
  name: data.name,
  categoryId: data.categoryId,
  price: BigInt(data.price),
  originalPrice: BigInt(data.originalPrice),
  description: data.description,
});
async function children(
  tx: Prisma.TransactionClient,
  id: string,
  data: Fields,
) {
  await tx.productImage.deleteMany({ where: { productId: id } });
  await tx.productSpecification.deleteMany({ where: { productId: id } });
  await tx.productImage.createMany({
    data: data.imageIds.map((uploadId, position) => ({
      productId: id,
      uploadId,
      position,
      url: `/api/v1/media/${uploadId}`,
    })),
  });
  try {
    if (Object.keys(data.specifications).length)
      await tx.productSpecification.createMany({
        data: Object.entries(data.specifications).map(([name, value]) => ({
          productId: id,
          name,
          value,
        })),
      });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new AppError(
        400,
        'Specification names must be unique, ignoring case and accents',
        'INVALID_SPECIFICATIONS',
      );
    throw error;
  }
}
export async function create(
  sellerId: string,
  data: z.infer<typeof s.createBody>,
) {
  return repository.transaction(async (tx) => {
    await validateContent(tx, sellerId, data);
    const p = await tx.product.create({
      data: { ...content(data), sellerId, stock: data.stock },
    });
    await children(tx, p.id, data);
    return present(
      await tx.product.findUniqueOrThrow({
        where: { id: p.id },
        include: repository.include,
      }),
    );
  });
}
async function locked(
  tx: Prisma.TransactionClient,
  id: string,
  expectedVersion: number,
  sellerId?: string,
) {
  await repository.lockProduct(tx, id);
  const p = await tx.product.findFirst({
    where: { id, ...(sellerId ? { sellerId } : {}) },
    include: repository.include,
  });
  if (!p) throw missing();
  if (p.version !== expectedVersion)
    throw new AppError(
      409,
      'Product changed. Reload before retrying.',
      'PRODUCT_CHANGED',
    );
  if (sellerId) await activeSeller(tx, sellerId);
  return p;
}
const draft = {
  published: false,
  reviewStatus: 'draft' as const,
  reviewNote: null,
  reviewedBy: null,
  reviewedAt: null,
};
export async function edit(
  id: string,
  sellerId: string,
  data: z.infer<typeof s.editBody>,
) {
  return repository.transaction(async (tx) => {
    await locked(tx, id, data.expectedVersion, sellerId);
    await validateContent(tx, sellerId, data);
    await tx.product.update({
      where: { id },
      data: { ...content(data), ...draft, version: { increment: 1 } },
    });
    await children(tx, id, data);
    return present(
      await tx.product.findUniqueOrThrow({
        where: { id },
        include: repository.include,
      }),
    );
  });
}
export async function stock(
  id: string,
  sellerId: string,
  data: z.infer<typeof s.stockBody>,
) {
  return repository.transaction(async (tx) => {
    await locked(tx, id, data.expectedVersion, sellerId);
    return present(
      await tx.product.update({
        where: { id },
        data: { stock: data.stock, version: { increment: 1 } },
        include: repository.include,
      }),
    );
  });
}
export async function submit(
  id: string,
  sellerId: string,
  expectedVersion: number,
) {
  return repository.transaction(async (tx) => {
    const p = await locked(tx, id, expectedVersion, sellerId);
    if (!['draft', 'rejected'].includes(p.reviewStatus))
      throw new AppError(
        409,
        'Only drafts or rejected products can be submitted',
        'INVALID_REVIEW_STATE',
      );
    if (!p.images.length || p.images.some((i) => !i.uploadId))
      throw new AppError(
        400,
        'Upload seller images before submitting',
        'INVALID_IMAGES',
      );
    await validateContent(tx, sellerId, {
      ...present(p),
      imageIds: p.images.map((i) => i.uploadId!),
      expectedVersion,
    });
    return present(
      await tx.product.update({
        where: { id },
        data: {
          published: false,
          reviewStatus: 'pending',
          reviewNote: null,
          reviewedBy: null,
          reviewedAt: null,
          version: { increment: 1 },
        },
        include: repository.include,
      }),
    );
  });
}
export async function review(
  id: string,
  actorId: string,
  data: z.infer<typeof s.reviewBody>,
) {
  return repository.transaction(async (tx) => {
    const p = await locked(tx, id, data.expectedVersion);
    if (
      data.decision === 'unpublish'
        ? !p.published
        : p.reviewStatus !== 'pending'
    )
      throw new AppError(
        409,
        'Product is not in the required review state',
        'INVALID_REVIEW_STATE',
      );
    if (data.decision === 'approve') {
      if (!p.sellerId || !p.images.length || p.images.some((i) => !i.uploadId))
        throw new AppError(
          400,
          'Seller and uploaded images are required',
          'INVALID_IMAGES',
        );
      await validateContent(tx, p.sellerId, {
        ...present(p),
        imageIds: p.images.map((i) => i.uploadId!),
        expectedVersion: data.expectedVersion,
      });
    }
    if (p.sellerId && ['approve', 'reject'].includes(data.decision))
      for (const recipient of await sellerRecipients(tx, p.sellerId))
        await enqueueMail(tx, {
          kind:
            data.decision === 'approve'
              ? 'product-approved'
              : 'product-rejected',
          to: recipient.email,
          audience: 'seller',
          productName: p.name,
        });
    const status: ProductReviewStatus =
      data.decision === 'approve'
        ? 'approved'
        : data.decision === 'reject'
          ? 'rejected'
          : 'draft';
    return present(
      await tx.product.update({
        where: { id },
        data: {
          published: data.decision === 'approve',
          reviewStatus: status,
          reviewNote: data.note,
          reviewedBy: actorId,
          reviewedAt: new Date(),
          version: { increment: 1 },
        },
        include: repository.include,
      }),
    );
  });
}
