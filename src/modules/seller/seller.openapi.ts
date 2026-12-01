import { z } from 'zod';
import { errorSchema } from '@/lib/errors.js';
import * as a from '@/modules/auth/auth.schema.js';
import * as s from './seller.schema.js';
const message = z.object({ message: z.string() });
const category = z.object({ id: z.uuid(), ...s.categoryBody.shape });
const seller = z.object({
  id: z.uuid(),
  code: z.string(),
  ...s.sellerBody.shape,
  commissionBps: z.number().int(),
  pricingMode: z.string(),
});
const page = z.object({
  items: z.array(s.productOutput),
  total: z.number(),
  pages: z.number(),
  page: z.number(),
});
type Entry = [
  string,
  string,
  string,
  z.ZodType | null,
  z.ZodType | 'image',
  number?,
];
const entries: Entry[] = [
  [
    '/seller/auth/accept-invitation',
    'post',
    'Accept a single-use invitation within 24 hours',
    s.acceptBody,
    z.object({ id: z.uuid(), email: z.string(), sellerId: z.uuid() }),
    201,
  ],
  [
    '/seller/auth/login',
    'post',
    'Sign in to an active seller business',
    a.loginBody,
    s.sellerSessionOutput,
  ],
  [
    '/seller/auth/session',
    'get',
    'Read seller session',
    null,
    s.sellerSessionOutput,
  ],
  ['/seller/auth/logout', 'post', 'Revoke seller session', null, message],
  [
    '/seller/auth/forgot-password',
    'post',
    'Request seller password recovery',
    a.forgotBody,
    message,
    202,
  ],
  [
    '/seller/auth/reset-password',
    'post',
    'Reset seller password and revoke all sessions',
    a.resetBody,
    message,
  ],
  ['/seller/products', 'get', 'List owned products, 20 per page', null, page],
  [
    '/seller/products',
    'post',
    'Create an unpublished draft; prices are seller base kobo',
    s.createBody,
    s.productOutput,
    201,
  ],
  ['/seller/products/{id}', 'get', 'Read owned product', null, s.productOutput],
  [
    '/seller/products/{id}',
    'put',
    'Replace product content and return to unpublished draft',
    s.editBody,
    s.productOutput,
  ],
  [
    '/seller/products/{id}/stock',
    'patch',
    'Set stock with version check; preserves approval',
    s.stockBody,
    s.productOutput,
  ],
  [
    '/seller/products/{id}/submit',
    'post',
    'Submit draft or rejected product for approval',
    s.versionBody,
    s.productOutput,
  ],
  [
    '/seller/images',
    'post',
    'Upload binary JPEG/PNG/WebP, at most 5 MiB and 16 megapixels; re-encoded WebP',
    null,
    s.imageOutput,
    201,
  ],
  ['/seller/images/{id}', 'get', 'Preview owned image', null, 'image'],
  [
    '/seller/images/{id}',
    'delete',
    'Delete an unused owned image',
    null,
    message,
  ],
  [
    '/media/{id}',
    'get',
    'Read image attached to a visible published product',
    null,
    'image',
  ],
  [
    '/admin/seller-invitations',
    'post',
    'Invite an account for an existing seller; operations roles only',
    s.inviteBody,
    z.object({
      token: a.token,
      expiresAt: z.iso.datetime(),
      email: z.string(),
      sellerId: z.uuid(),
    }),
    201,
  ],
  ['/admin/sellers', 'get', 'List seller businesses', null, z.array(seller)],
  [
    '/admin/sellers/{id}',
    'put',
    'Update seller pickup details or suspend business; operations roles only',
    s.sellerBody,
    seller,
  ],
  ['/admin/categories', 'get', 'List all categories', null, z.array(category)],
  [
    '/admin/categories',
    'post',
    'Create category; operations roles only',
    s.categoryBody,
    category,
    201,
  ],
  [
    '/admin/categories/{id}',
    'put',
    'Replace category; operations roles only',
    s.categoryBody,
    category,
  ],
  [
    '/admin/products',
    'get',
    'List products for moderation, optionally by status',
    null,
    page,
  ],
  [
    '/admin/products/{id}',
    'get',
    'Read product for moderation',
    null,
    s.productOutput,
  ],
  [
    '/admin/products/{id}/review',
    'post',
    'Approve/reject pending product or unpublish listing; operations roles only',
    s.reviewBody,
    s.productOutput,
  ],
  [
    '/admin/product-images/{id}',
    'get',
    'Preview uploaded image for review',
    null,
    'image',
  ],
];
const json = (schema: z.ZodType, io: 'input' | 'output' = 'output') => ({
  'application/json': {
    schema: z.toJSONSchema(schema, { io, target: 'draft-2020-12' }),
  },
});
export const sellerPaths: Record<string, Record<string, unknown>> = {};
for (const [path, method, summary, body, output, code = 200] of entries) {
  const admin = path.startsWith('/admin/');
  const publicRoute =
    path.startsWith('/media/') ||
    (path.startsWith('/seller/auth/') &&
      !['/seller/auth/session', '/seller/auth/logout'].includes(path));
  const parameters: object[] = [];
  if (path.includes('{id}'))
    parameters.push({
      name: 'id',
      in: 'path',
      required: true,
      schema: z.toJSONSchema(z.uuid()),
    });
  if (method !== 'get') {
    parameters.push({
      name: 'X-CADNA-Client',
      in: 'header',
      required: true,
      schema: { const: 'web' },
    });
    if (!publicRoute)
      parameters.push({
        name: 'X-CSRF-Token',
        in: 'header',
        required: true,
        schema: z.toJSONSchema(a.token),
      });
  }
  if (
    method === 'get' &&
    ['/seller/products', '/admin/products'].includes(path)
  )
    for (const [name, schema] of Object.entries(s.productQuery.shape))
      parameters.push({
        name,
        in: 'query',
        schema: z.toJSONSchema(schema, { io: 'input' }),
      });
  const upload = path === '/seller/images';
  (sellerPaths['/api/v1' + path] ??= {})[method] = {
    tags: [admin ? 'Catalogue management' : 'Seller'],
    summary,
    security: publicRoute
      ? []
      : [admin ? { adminSession: [] } : { sellerSession: [] }],
    parameters,
    ...(upload
      ? {
          requestBody: {
            required: true,
            content: Object.fromEntries(
              ['image/jpeg', 'image/png', 'image/webp'].map((type) => [
                type,
                { schema: { type: 'string', format: 'binary' } },
              ]),
            ),
          },
        }
      : body
        ? { requestBody: { required: true, content: json(body, 'input') } }
        : {}),
    responses: {
      [code]: {
        description: 'Success',
        content:
          output === 'image'
            ? { 'image/webp': { schema: { type: 'string', format: 'binary' } } }
            : json(z.object({ success: z.literal(true), data: output })),
      },
      ...Object.fromEntries(
        [400, 401, 403, 404, 409, 413, 429, 500].map((status) => [
          status,
          { description: 'Request failed', content: json(errorSchema) },
        ]),
      ),
    },
  };
}
