import mongoose from 'mongoose';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import { hashPassword, hashToken, newToken, verifyPassword } from '../../utils/crypto.js';
import { createLockout } from '../../utils/lockout.js';
import { withTransaction } from '../../utils/transaction.js';
import { recordActivity } from '../activity/activity.service.js';
import { sendPasswordResetEmail } from './adminEmails.js';
import { endAllSessions } from './adminSession.js';
import { AdminUser } from './adminUser.model.js';
import { LoginAttempt } from './loginAttempt.model.js';

export const RESET_MINUTES = 30;
/** One reset email a minute per person, so the form can't flood an inbox. */
const RESET_EVERY_MS = 60_000;

const MINUTE = 60_000;
const later = (ms) => new Date(Date.now() + ms);
const future = () => mongoose.trusted({ $gt: new Date() });

export const publicUser = (admin) => ({
  id: String(admin._id),
  name: admin.name,
  email: admin.email,
  role: admin.role,
});

const lockout = createLockout(LoginAttempt);

/**
 * Checks an email and password. One answer for a wrong email or a wrong
 * password, so the form can't be used to find out who is on the team.
 * Resolves to the team member; throws TOO_MANY_ATTEMPTS, WRONG_PASSWORD
 * or ACCOUNT_DEACTIVATED.
 */
export async function checkPassword({ email, password }) {
  const attempts = await lockout.check(email);

  const admin = await AdminUser.findOne({ email }).select('+passwordHash');
  // Invited people have no password yet, so they can't get past this.
  const ok = await verifyPassword(password, admin?.passwordHash);
  if (!ok) await lockout.fail(email, attempts);

  await lockout.clear(email);
  if (admin.status !== 'active') {
    throw AppError.forbidden('ACCOUNT_DEACTIVATED', 'Sign-in is turned off for this account');
  }
  admin.lastSignInAt = new Date();
  await admin.save();
  return admin;
}

/** Always succeeds: the answer never says whether the email is on the team. */
export async function requestPasswordReset({ email }) {
  const admin = await AdminUser.findOne({ email, status: 'active' });
  if (!admin) return;
  const last = admin.passwordReset?.requestedAt;
  if (last && Date.now() - last.getTime() < RESET_EVERY_MS) return;

  const token = newToken();
  admin.passwordReset = {
    tokenHash: hashToken(token),
    expiresAt: later(RESET_MINUTES * MINUTE),
    requestedAt: new Date(),
  };
  await admin.save();
  try {
    await sendPasswordResetEmail({
      to: admin.email,
      name: admin.name,
      token,
      minutes: RESET_MINUTES,
    });
  } catch (err) {
    logger.error({ err, adminId: admin.id }, 'Password reset email failed');
  }
}

/** Sets a new password from an emailed link, then signs out every browser. */
export async function resetPassword(req, { token, password }) {
  const admin = await AdminUser.findOne({
    'passwordReset.tokenHash': hashToken(token),
    'passwordReset.expiresAt': future(),
    status: 'active',
  });
  if (!admin) {
    throw AppError.badRequest('RESET_LINK_INVALID', 'This reset link is used or expired');
  }
  if (samePassword(password, admin.email)) throw passwordIsEmail();

  admin.passwordHash = await hashPassword(password);
  admin.passwordReset = undefined;
  await withTransaction(async (session) => {
    await admin.save({ session });
    await endAllSessions(admin._id, { session });
    await lockout.clear(admin.email, { session });
    await recordActivity(
      { id: req.id, admin: { id: admin._id } },
      { action: 'admin.password_reset', target: { kind: 'admin', id: admin._id } },
      { session },
    );
  });
  return { email: admin.email };
}

function findInvite(token) {
  return AdminUser.findOne({
    'invite.tokenHash': hashToken(token),
    'invite.expiresAt': future(),
    status: 'invited',
  });
}

const inviteInvalid = () =>
  AppError.badRequest('INVITE_LINK_INVALID', 'This invite link is used or expired');

const samePassword = (password, email) => password.trim().toLowerCase() === email;
const passwordIsEmail = () =>
  AppError.validation(
    [{ field: 'password', code: 'PASSWORD_IS_EMAIL', message: 'Password is the email' }],
    { code: 'PASSWORD_IS_EMAIL', field: 'password' },
  );

/** For the "choose your password" page: who the invite is for. */
export async function getInvite({ token }) {
  const admin = await findInvite(token);
  if (!admin) throw inviteInvalid();
  return { name: admin.name, email: admin.email, role: admin.role };
}

/** The invited person chooses a password; they can sign in from now on. */
export async function acceptInvite(req, { token, password }) {
  const admin = await findInvite(token);
  if (!admin) throw inviteInvalid();
  if (samePassword(password, admin.email)) throw passwordIsEmail();

  admin.passwordHash = await hashPassword(password);
  admin.status = 'active';
  admin.joinedAt = new Date();
  admin.invite = undefined;
  await withTransaction(async (session) => {
    await admin.save({ session });
    await recordActivity(
      { id: req.id, admin: { id: admin._id } },
      { action: 'team.joined', target: { kind: 'admin', id: admin._id } },
      { session },
    );
  });
  return { email: admin.email };
}
