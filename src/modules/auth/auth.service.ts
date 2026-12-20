import { enqueueTemplate as enqueueMail } from '@/modules/mail/mail.outbox.js';
import type { User } from '@prisma/client';
import type { z } from 'zod';
import { AppError } from '@/lib/errors.js';
import {
  authDb,
  invalidCredentials,
  profile,
  throttle,
  uniqueConflict,
} from './auth.repository.js';
import {
  digest,
  opaqueToken,
  hashPassword,
  verifyPassword,
  dummyPassword,
} from './auth.crypto.js';
import { newSession, adminRoles } from './auth.session.js';
import type { registerBody, profileBody } from './auth.schema.js';
export async function register(data: z.infer<typeof registerBody>) {
  const passwordHash = await hashPassword(data.password);
  try {
    const user = await authDb.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: data.email,
          fullName: data.fullName,
          phone: data.phone,
          passwordHash,
        },
      });
      await enqueueMail(tx, {
        kind: 'welcome',
        to: created.email,
        audience: 'customer',
      });
      return created;
    });
    return profile(user);
  } catch (error) {
    if (uniqueConflict(error))
      throw new AppError(409, 'Email is already registered', 'EMAIL_IN_USE');
    throw error;
  }
}
export async function credentials(
  email: string,
  password: string,
  admin: boolean | 'seller',
) {
  await throttle('login', email);
  const user = await authDb.user.findUnique({ where: { email } });
  const valid = await verifyPassword(
    password,
    user?.passwordHash ?? (await dummyPassword()),
  );
  if (
    !valid ||
    !user ||
    !user.active ||
    (admin === 'seller'
      ? user.role !== 'SELLER'
      : admin
        ? !adminRoles.includes(user.role)
        : user.role !== 'CUSTOMER')
  )
    throw invalidCredentials();
  return user;
}
export async function customerLogin(email: string, password: string) {
  const user = await credentials(email, password, false);
  const session = newSession(user, false);
  await authDb.$transaction(async (tx) => {
    const locked = await tx.user.updateMany({
      where: {
        id: user.id,
        authVersion: user.authVersion,
        active: true,
        role: 'CUSTOMER',
      },
      data: { authVersion: { increment: 0 } },
    });
    if (!locked.count) throw invalidCredentials();
    await tx.session.create({ data: session.data });
  });
  return { user, session };
}
export async function forgotPassword(email: string, admin: boolean | 'seller') {
  await throttle('reset-request', email, 5);
  const user = await authDb.user.findUnique({ where: { email } });
  if (
    !user ||
    !user.active ||
    (admin === 'seller'
      ? user.role !== 'SELLER'
      : admin
        ? !adminRoles.includes(user.role)
        : user.role !== 'CUSTOMER')
  )
    return;
  const raw = opaqueToken();
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  await authDb.$transaction(async (tx) => {
    const locked = await tx.user.updateMany({
      where: { id: user.id, authVersion: user.authVersion, active: true },
      data: { authVersion: { increment: 0 } },
    });
    if (!locked.count) return;
    await tx.passwordReset.deleteMany({ where: { userId: user.id } });
    await tx.passwordReset.create({
      data: {
        tokenHash: digest(raw),
        userId: user.id,
        authVersion: user.authVersion,
        expiresAt,
      },
    });
    await enqueueMail(
      tx,
      {
        kind: 'password-reset',
        to: user.email,
        audience: admin === 'seller' ? 'seller' : admin ? 'admin' : 'customer',
        token: raw,
      },
      expiresAt,
    );
  });
}
export async function resetPassword(
  raw: string,
  password: string,
  admin: boolean | 'seller',
) {
  const reset = await authDb.passwordReset.findUnique({
    where: { tokenHash: digest(raw) },
    include: { user: true },
  });
  const invalid = () =>
    new AppError(400, 'Invalid or expired reset token', 'INVALID_RESET_TOKEN');
  if (
    !reset ||
    reset.expiresAt <= new Date() ||
    !reset.user.active ||
    reset.authVersion !== reset.user.authVersion ||
    (admin === 'seller'
      ? reset.user.role !== 'SELLER'
      : admin
        ? !adminRoles.includes(reset.user.role)
        : reset.user.role !== 'CUSTOMER')
  )
    throw invalid();
  const passwordHash = await hashPassword(password);
  await authDb.$transaction(async (tx) => {
    const changed = await tx.user.updateMany({
      where: { id: reset.userId, authVersion: reset.authVersion, active: true },
      data: { passwordHash, authVersion: { increment: 1 } },
    });
    if (!changed.count) throw invalid();
    const consumed = await tx.passwordReset.deleteMany({
      where: { tokenHash: reset.tokenHash, expiresAt: { gt: new Date() } },
    });
    if (!consumed.count) throw invalid();
    await tx.passwordReset.deleteMany({ where: { userId: reset.userId } });
    await tx.session.deleteMany({ where: { userId: reset.userId } });
    await tx.mfaChallenge.deleteMany({ where: { userId: reset.userId } });
    await enqueueMail(tx, {
      kind: 'password-changed',
      to: reset.user.email,
      audience: admin === 'seller' ? 'seller' : admin ? 'admin' : 'customer',
    });
  });
}
export async function updateProfile(
  user: User,
  data: z.infer<typeof profileBody>,
) {
  const emailChanged = data.email !== undefined && data.email !== user.email;
  if (emailChanged) await throttle('profile-email', user.id);
  if (
    emailChanged &&
    (!data.currentPassword ||
      !(await verifyPassword(data.currentPassword, user.passwordHash)))
  )
    throw invalidCredentials();
  try {
    return await authDb.$transaction(async (tx) => {
      const changed = await tx.user.updateMany({
        where: {
          id: user.id,
          authVersion: user.authVersion,
          active: true,
          role: 'CUSTOMER',
        },
        data: {
          fullName: data.fullName,
          phone: data.phone,
          email: data.email,
          authVersion: { increment: emailChanged ? 1 : 0 },
        },
      });
      if (!changed.count) throw invalidCredentials();
      if (emailChanged) {
        await tx.session.deleteMany({ where: { userId: user.id } });
        await tx.passwordReset.deleteMany({ where: { userId: user.id } });
      }
      return {
        profile: profile(
          await tx.user.findUniqueOrThrow({ where: { id: user.id } }),
        ),
        reauthenticate: emailChanged,
      };
    });
  } catch (error) {
    if (uniqueConflict(error))
      throw new AppError(409, 'Email is already registered', 'EMAIL_IN_USE');
    throw error;
  }
}
