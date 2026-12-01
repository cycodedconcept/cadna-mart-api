import type { RequestHandler, Response } from 'express';
import { env } from '@/config/env.js';
import { prisma } from '@/lib/prisma.js';
import { AppError } from '@/lib/errors.js';
import { token } from '@/modules/auth/auth.schema.js';
import { digest } from '@/modules/auth/auth.crypto.js';
import { profile } from '@/modules/auth/auth.repository.js';
import { identity } from '@/modules/auth/auth.session.js';
export const sellerCookie = () =>
  `${env.NODE_ENV === 'production' ? '__Host-' : ''}cadna_seller`;
const options = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
};
export const setCookie = (res: Response, raw: string, expires: Date) =>
  res.cookie(sellerCookie(), raw, { ...options, expires });
export const clearCookie = (res: Response) =>
  res.clearCookie(sellerCookie(), options);
export const authenticateSeller: RequestHandler = async (req, res, next) => {
  const values = (req.headers.cookie ?? '')
    .split(';')
    .map((v) => v.trim())
    .filter((v) => v.startsWith(sellerCookie() + '='));
  const raw = token.safeParse(
    values.length === 1
      ? values[0]!.slice(sellerCookie().length + 1)
      : undefined,
  );
  const session = raw.success
    ? await prisma.session.findUnique({
        where: { tokenHash: digest(raw.data) },
        include: { user: { include: { seller: true } } },
      })
    : null;
  if (
    !session ||
    session.expiresAt <= new Date() ||
    !session.user.active ||
    session.authVersion !== session.user.authVersion
  )
    throw new AppError(401, 'Authentication required', 'UNAUTHENTICATED');
  if (session.user.role !== 'SELLER' || !session.user.seller?.active)
    throw new AppError(403, 'Seller access denied', 'FORBIDDEN');
  res.locals.identity = { user: session.user, session };
  next();
};
export const sellerId = (res: Response) => identity(res).user.sellerId!;
export const sessionOutput = (res: Response) => {
  const { user, session } = identity(res);
  return {
    profile: profile(user),
    sellerId: user.sellerId!,
    csrfToken: session.csrfToken,
    expiresAt: session.expiresAt.toISOString(),
  };
};
