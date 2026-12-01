import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma.js';
import { PAGE_SIZE, type ProductQuery } from './catalogue.schema.js';
export const visible: Prisma.ProductWhereInput = {
  published: true,
  category: { active: true },
  OR: [{ sellerId: null }, { seller: { active: true } }],
};
const include = {
  seller: true,
  images: { orderBy: { position: 'asc' as const } },
  specifications: { orderBy: { name: 'asc' as const } },
} satisfies Prisma.ProductInclude;
export type ProductRecord = Prisma.ProductGetPayload<{
  include: typeof include;
}>;
const categorySelect = { id: true, name: true, image: true } as const;
const categoryArgs = {
  where: { active: true },
  select: categorySelect,
  orderBy: [{ name: 'asc' as const }, { id: 'asc' as const }],
};
export const categories = () => prisma.category.findMany(categoryArgs);
export const product = (id: string) =>
  prisma.product.findFirst({ where: { ...visible, id }, include });
export function products(query: ProductQuery) {
  // Filter and sort using the same exact customer price exposed by the serializer.
  const consumerPrice = Prisma.sql`(p.price + CASE WHEN s.pricingMode = 'markup' THEN CEIL(CAST(p.price AS DECIMAL(40,0)) * s.commissionBps / 10000) ELSE 0 END)`;
  const filters = Prisma.sql`p.published = true AND c.active = true AND (s.id IS NULL OR s.active = true)
    AND ${consumerPrice} >= ${BigInt(query.min ?? 0)} AND ${consumerPrice} <= ${BigInt(query.max ?? Number.MAX_SAFE_INTEGER)}
    ${query.q ? Prisma.sql`AND p.name LIKE ${'%' + query.q.replace(/[\\%_]/g, '\\$&') + '%'}` : Prisma.empty}
    ${query.category ? Prisma.sql`AND p.categoryId = ${query.category}` : Prisma.empty}
    ${query.available === '1' ? Prisma.sql`AND p.stock > 0` : Prisma.empty}`;
  const from = Prisma.sql`FROM products p JOIN categories c ON c.id = p.categoryId LEFT JOIN sellers s ON s.id = p.sellerId WHERE ${filters}`;
  const sorting =
    query.sort === 'name'
      ? Prisma.sql`p.name ASC`
      : query.sort === 'price-asc'
        ? Prisma.sql`${consumerPrice} ASC`
        : Prisma.sql`${consumerPrice} DESC`;
  return prisma.$transaction(
    async (tx) => {
      const counts = await tx.$queryRaw<{ total: bigint }[]>(
        Prisma.sql`SELECT COUNT(*) AS total ${from}`,
      );
      const total = Number(counts[0]!.total);
      const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
      const page = Math.min(query.page, pages);
      const ids = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT p.id ${from} ORDER BY ${sorting}, p.id ASC LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`,
      );
      const rows = await tx.product.findMany({
        where: { id: { in: ids.map((r) => r.id) } },
        include,
      });
      const byId = new Map(rows.map((r) => [r.id, r]));
      return { total, pages, page, items: ids.map((r) => byId.get(r.id)!) };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export function home() {
  return prisma.$transaction(
    async (tx) => ({
      categories: await tx.category.findMany(categoryArgs),
      featuredProducts: await tx.product.findMany({
        where: { ...visible, featured: true },
        include,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: PAGE_SIZE,
      }),
    }),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
