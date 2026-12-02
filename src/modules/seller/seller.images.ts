import sharp from 'sharp';
import { prisma } from '@/lib/prisma.js';
import { AppError } from '@/lib/errors.js';
import * as repository from './seller.repository.js';
export async function upload(
  sellerId: string,
  bytes: Buffer,
  contentType: string,
) {
  let output;
  try {
    const image = sharp(bytes, { limitInputPixels: 16000000, failOn: 'error' });
    const metadata = await image.metadata();
    if (
      `image/${metadata.format}` !== contentType ||
      (metadata.pages ?? 1) !== 1
    )
      throw new Error('Unsupported image');
    output = await image
      .rotate()
      .resize({
        width: 2048,
        height: 2048,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 85 })
      .toBuffer({ resolveWithObject: true });
    if (output.data.length > 1048576) throw new Error('Image too large');
  } catch {
    throw new AppError(
      400,
      'Use a valid, single-frame JPEG, PNG or WebP image (maximum 16 megapixels)',
      'INVALID_IMAGE',
    );
  }
  const { data, info } = output;
  return repository.transaction(async (tx) => {
    await repository.lockSeller(tx, sellerId);
    if (!(await tx.seller.findFirst({ where: { id: sellerId, active: true } })))
      throw new AppError(403, 'Seller access denied', 'FORBIDDEN');
    if ((await tx.sellerImage.count({ where: { sellerId } })) >= 100)
      throw new AppError(
        409,
        'Seller image limit reached. Delete unused images first.',
        'IMAGE_LIMIT',
      );
    const image = await tx.sellerImage.create({
      data: {
        sellerId,
        bytes: new Uint8Array(data),
        width: info.width,
        height: info.height,
      },
      select: { id: true, width: true, height: true },
    });
    return { ...image, url: `/api/v1/media/${image.id}` };
  });
}
export async function read(
  id: string,
  scope: 'public' | 'admin' | { sellerId: string },
) {
  const image = await prisma.sellerImage.findFirst({
    where: {
      id,
      ...(typeof scope === 'object'
        ? { sellerId: scope.sellerId }
        : scope === 'public'
          ? {
              products: {
                some: {
                  product: {
                    published: true,
                    category: { active: true },
                    seller: { active: true },
                  },
                },
              },
            }
          : {}),
    },
  });
  if (!image) throw new AppError(404, 'Image not found', 'IMAGE_NOT_FOUND');
  return Buffer.from(image.bytes);
}
export async function remove(id: string, sellerId: string) {
  return repository.transaction(async (tx) => {
    await repository.lockSeller(tx, sellerId);
    const image = await tx.sellerImage.findFirst({
      where: { id, sellerId },
      select: { id: true, products: { select: { id: true }, take: 1 } },
    });
    if (!image) throw new AppError(404, 'Image not found', 'IMAGE_NOT_FOUND');
    if (image.products.length)
      throw new AppError(409, 'Image is attached to a product', 'IMAGE_IN_USE');
    await tx.sellerImage.delete({ where: { id } });
    return { message: 'Image deleted.' };
  });
}
