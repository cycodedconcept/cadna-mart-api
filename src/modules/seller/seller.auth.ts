import { enqueueTemplate as enqueueMail } from '@/modules/mail/mail.outbox.js';
import { prisma } from '@/lib/prisma.js';
import { AppError } from '@/lib/errors.js';
import {
  digest,
  opaqueToken,
  hashPassword,
} from '@/modules/auth/auth.crypto.js';
import { credentials } from '@/modules/auth/auth.service.js';
import { newSession } from '@/modules/auth/auth.session.js';
import {
  invalidCredentials,
  throttle,
  uniqueConflict,
} from '@/modules/auth/auth.repository.js';
import * as repository from './seller.repository.js';
export async function invite(input: {
  sellerId: string;
  email: string;
  fullName: string;
}) {
  const raw = opaqueToken();
  const expiresAt = new Date(Date.now() + 86400000);
  return repository.transaction(async (tx) => {
    await repository.lockSeller(tx, input.sellerId);
    if (
      !(await tx.seller.findFirst({
        where: { id: input.sellerId, active: true },
      }))
    )
      throw new AppError(404, 'Active seller not found', 'SELLER_NOT_FOUND');
    if (await tx.user.findUnique({ where: { email: input.email } }))
      throw new AppError(409, 'Email is already registered', 'EMAIL_IN_USE');
    await tx.sellerInvitation.upsert({
      where: { email: input.email },
      update: { ...input, tokenHash: digest(raw), expiresAt },
      create: { ...input, tokenHash: digest(raw), expiresAt },
    });
    await enqueueMail(
      tx,
      {
        kind: 'seller-invitation',
        to: input.email,
        audience: 'seller',
        token: raw,
      },
      expiresAt,
    );
    return {
      token: raw,
      expiresAt: expiresAt.toISOString(),
      email: input.email,
      sellerId: input.sellerId,
    };
  });
}
export async function accept(raw: string, password: string) {
  await throttle('seller-invite', digest(raw), 5);
  const initial = await prisma.sellerInvitation.findUnique({
    where: { tokenHash: digest(raw) },
  });
  const invalid = () =>
    new AppError(400, 'Invalid or expired invitation', 'INVALID_INVITATION');
  if (!initial || initial.expiresAt <= new Date()) throw invalid();
  const passwordHash = await hashPassword(password);
  try {
    return await repository.transaction(async (tx) => {
      await repository.lockSeller(tx, initial.sellerId);
      if (
        !(await tx.seller.findFirst({
          where: { id: initial.sellerId, active: true },
        }))
      )
        throw invalid();
      const invitation = await tx.sellerInvitation.findUnique({
        where: { tokenHash: digest(raw) },
      });
      if (!invitation || invitation.expiresAt <= new Date()) throw invalid();
      const consumed = await tx.sellerInvitation.deleteMany({
        where: {
          tokenHash: invitation.tokenHash,
          expiresAt: { gt: new Date() },
        },
      });
      if (!consumed.count) throw invalid();
      const user = await tx.user.create({
        data: {
          email: invitation.email,
          fullName: invitation.fullName,
          passwordHash,
          role: 'SELLER',
          sellerId: invitation.sellerId,
        },
      });
      await enqueueMail(tx, {
        kind: 'seller-activated',
        to: user.email,
        audience: 'seller',
      });
      return { id: user.id, email: user.email, sellerId: invitation.sellerId };
    });
  } catch (error) {
    if (uniqueConflict(error))
      throw new AppError(409, 'Email is already registered', 'EMAIL_IN_USE');
    throw error;
  }
}
export async function login(email: string, password: string) {
  const user = await credentials(email, password, 'seller');
  if (!user.sellerId) throw invalidCredentials();
  const session = newSession(user, false);
  await repository.transaction(async (tx) => {
    await repository.lockSeller(tx, user.sellerId!);
    if (
      !(await tx.seller.findFirst({
        where: { id: user.sellerId!, active: true },
      }))
    )
      throw invalidCredentials();
    const changed = await tx.user.updateMany({
      where: {
        id: user.id,
        role: 'SELLER',
        active: true,
        authVersion: user.authVersion,
        sellerId: user.sellerId,
      },
      data: { authVersion: { increment: 0 } },
    });
    if (!changed.count) throw invalidCredentials();
    await tx.session.create({ data: session.data });
  });
  return { user, session };
}
// Exposed as a function for controlled failure testing, not arbitrary raw queries.
export const revoke = (tokenHash: string) =>
  prisma.session.deleteMany({ where: { tokenHash } });
