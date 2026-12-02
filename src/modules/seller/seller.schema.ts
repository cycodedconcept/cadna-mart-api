import { z } from 'zod';
import { email, password, token } from '@/modules/auth/auth.schema.js';
import { queryFields } from '@/modules/catalogue/catalogue.schema.js';
export const uuid = z.uuid().transform((id) => id.toLowerCase());
export const idParams = z.strictObject({ id: uuid });
const empty = z.strictObject({});
export const input = (
  body: z.ZodType = empty.optional(),
  params: z.ZodType = empty,
  query: z.ZodType = empty,
) => z.object({ body, params, query });
export const acceptBody = z
  .strictObject({ token, password, confirmPassword: z.string() })
  .refine((v) => v.password === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords must match',
  });
export const inviteBody = z.strictObject({
  sellerId: uuid,
  email,
  fullName: z.string().trim().min(2).max(120),
});
export const version = z.number().int().min(1).max(2147483646);
export const versionBody = z.strictObject({ expectedVersion: version });
export const money = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER);
export const fields = {
  name: z.string().trim().min(2).max(255),
  categoryId: uuid,
  price: money,
  originalPrice: money,
  description: z.string().trim().min(1).max(10000),
  imageIds: z
    .array(uuid)
    .min(1)
    .max(8)
    .refine((v) => new Set(v).size === v.length, 'Duplicate image'),
  specifications: z
    .record(
      z.string().trim().min(1).max(120),
      z.string().trim().min(1).max(2048),
    )
    .refine((v) => Object.keys(v).length <= 30, 'At most 30 specifications'),
};
export const createBody = z
  .strictObject({ ...fields, stock: z.number().int().min(0).max(1000000) })
  .refine((v) => v.originalPrice >= v.price, {
    path: ['originalPrice'],
    message: 'Must be at least price',
  });
export const editBody = z
  .strictObject({ ...fields, expectedVersion: version })
  .refine((v) => v.originalPrice >= v.price, {
    path: ['originalPrice'],
    message: 'Must be at least price',
  });
export const stockBody = z.strictObject({
  expectedVersion: version,
  stock: z.number().int().min(0).max(1000000),
});
export const reviewBody = z.strictObject({
  expectedVersion: version,
  decision: z.enum(['approve', 'reject', 'unpublish']),
  note: z.string().trim().min(1).max(1000),
});
export const productQuery = z.strictObject({
  page: queryFields.page,
  status: z.enum(['draft', 'pending', 'approved', 'rejected']).optional(),
});
export const productOutput = z.object({
  id: z.uuid(),
  sellerId: z.uuid().nullable(),
  name: z.string(),
  categoryId: z.uuid(),
  price: money,
  originalPrice: money,
  consumerPrice: money,
  stock: z.number().int(),
  description: z.string(),
  reviewStatus: z.enum(['draft', 'pending', 'approved', 'rejected']),
  published: z.boolean(),
  version: z.number().int(),
  reviewNote: z.string().nullable(),
  images: z.array(z.object({ id: z.uuid().nullable(), url: z.string() })),
  specifications: z.record(z.string(), z.string()),
});
export const imageOutput = z.object({
  id: z.uuid(),
  url: z.string(),
  width: z.number().int(),
  height: z.number().int(),
});
export const sellerSessionOutput = z.object({
  profile: z.object({
    id: z.uuid(),
    fullName: z.string(),
    email: z.string(),
    phone: z.string(),
  }),
  sellerId: z.uuid(),
  csrfToken: token,
  expiresAt: z.iso.datetime(),
});
export const sellerBody = z.strictObject({
  name: z.string().trim().min(2).max(120),
  pickupAddress: z.string().trim().min(2).max(500),
  city: z.string().trim().min(2).max(120),
  state: z.string().trim().min(2).max(120),
  instructions: z.string().trim().max(5000),
  active: z.boolean(),
});
export const categoryBody = z.strictObject({
  name: z.string().trim().min(2).max(120),
  image: z
    .string()
    .url()
    .max(2048)
    .refine((v) => /^https:\/\//i.test(v), 'HTTPS required'),
  active: z.boolean(),
});
