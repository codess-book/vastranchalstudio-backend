import mongoose from 'mongoose';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import {
  hashCode,
  hashPassword,
  hashToken,
  newCode,
  newToken,
  verifyPassword,
} from '../../utils/crypto.js';
import { createLockout } from '../../utils/lockout.js';
import { withTransaction } from '../../utils/transaction.js';
import { verifyGoogleCredential } from '../../services/google/index.js';
import { sendPasswordResetEmail, sendVerifyEmail } from './accountEmails.js';
import { Customer } from './customer.model.js';
import { CustomerLoginAttempt } from './customerLoginAttempt.model.js';
import { endSessions } from './customerSession.js';

export const RESET_MINUTES = 30;
/** One reset email a minute per person, so the form can't flood an inbox. */
const RESET_EVERY_MS = 60_000;

export const VERIFY_HOURS = 24;
/** One "confirm your email" email a minute per person. */
const VERIFY_EVERY_MS = 60_000;
/** The code in that email: short, so it lives short and allows few tries. */
export const CODE_MINUTES = 15;
const CODE_TRIES = 5;

const lockout = createLockout(CustomerLoginAttempt);

/** What the shop sees about the signed-in shopper. */
export const publicCustomer = (c) => ({
  id: String(c._id),
  name: c.name,
  email: c.email,
  phone: c.phone ?? '',
  gender: c.gender ?? null,
  birthday: c.birthday ?? '',
  hasPassword: Boolean(c.passwordSetAt),
  hasGoogle: Boolean(c.googleId),
  emailVerified: Boolean(c.emailVerifiedAt),
  createdAt: c.createdAt,
});

const emailTaken = () =>
  AppError.conflict('EMAIL_TAKEN', 'An account with this email already exists', {
    field: 'email',
  });

const samePassword = (password, email) => password.trim().toLowerCase() === email;
const passwordIsEmail = () =>
  AppError.validation(
    [{ field: 'password', code: 'PASSWORD_IS_EMAIL', message: 'Password is the email' }],
    { code: 'PASSWORD_IS_EMAIL', field: 'password' },
  );

const blocked = () =>
  AppError.forbidden('ACCOUNT_BLOCKED', 'Sign-in is turned off for this account');

export async function register({ name, email, password, phone }) {
  if (samePassword(password, email)) throw passwordIsEmail();
  if (await Customer.exists({ email })) throw emailTaken();

  try {
    return await Customer.create({
      name,
      email,
      ...(phone && { phone }),
      passwordHash: await hashPassword(password),
      passwordSetAt: new Date(),
      lastSignInAt: new Date(),
    });
  } catch (err) {
    // Two sign-ups with the same email at the same moment.
    if (err?.code === 11000) throw emailTaken();
    throw err;
  }
}

/**
 * Checks an email and password. One answer for a wrong email or a wrong
 * password; 5 wrong tries lock the email for 15 minutes.
 */
export async function checkPassword({ email, password }) {
  const attempts = await lockout.check(email);

  const customer = await Customer.findOne({ email }).select('+passwordHash');
  // An account made with Google has no password, so it can't get past this.
  const ok = await verifyPassword(password, customer?.passwordHash);
  if (!ok) await lockout.fail(email, attempts);

  await lockout.clear(email);
  if (customer.status !== 'active') throw blocked();
  customer.lastSignInAt = new Date();
  await customer.save();
  return customer;
}

export async function updateProfile(customer, body) {
  if (body.name !== undefined) customer.name = body.name;
  if (body.phone !== undefined) customer.phone = body.phone || undefined;
  if (body.gender !== undefined) customer.gender = body.gender ?? undefined;
  if (body.birthday !== undefined) customer.birthday = body.birthday || undefined;
  await customer.save();
  return customer;
}

/**
 * Changes the password (or sets a first one on a Google account) and signs
 * out every other device, in case someone else knew the old one.
 */
export async function changePassword(req, { current, password }) {
  const customer = await Customer.findById(req.customer._id).select('+passwordHash');
  if (customer.passwordHash) {
    const ok = current !== undefined && (await verifyPassword(current, customer.passwordHash));
    if (!ok) {
      throw AppError.validation(
        [{ field: 'current', code: 'CURRENT_PASSWORD_WRONG', message: 'Wrong current password' }],
        { code: 'CURRENT_PASSWORD_WRONG', field: 'current' },
      );
    }
  }
  if (samePassword(password, customer.email)) throw passwordIsEmail();

  customer.passwordHash = await hashPassword(password);
  customer.passwordSetAt = new Date();
  await withTransaction(async (session) => {
    await customer.save({ session });
    await endSessions(customer._id, { keep: req.customerSession._id, session });
  });
  return customer;
}

/** Always succeeds: the answer never says whether the email has an account. */
export async function requestPasswordReset({ email }) {
  const customer = await Customer.findOne({ email, status: 'active' });
  if (!customer) return;
  const last = customer.passwordReset?.requestedAt;
  if (last && Date.now() - last.getTime() < RESET_EVERY_MS) return;

  const token = newToken();
  customer.passwordReset = {
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + RESET_MINUTES * 60_000),
    requestedAt: new Date(),
  };
  await customer.save();
  try {
    await sendPasswordResetEmail({
      to: customer.email,
      name: customer.name,
      token,
      minutes: RESET_MINUTES,
    });
  } catch (err) {
    logger.error({ err, customerId: customer.id }, 'Password reset email failed');
  }
}

/**
 * Sets a new password from an emailed link and signs out every device.
 * Resolves to the shopper, whom the route then signs in on this device.
 */
export async function resetPassword({ token, password }) {
  const customer = await Customer.findOne({
    'passwordReset.tokenHash': hashToken(token),
    'passwordReset.expiresAt': mongoose.trusted({ $gt: new Date() }),
    status: 'active',
  });
  if (!customer) {
    throw AppError.badRequest('RESET_LINK_INVALID', 'This reset link is used or expired');
  }
  if (samePassword(password, customer.email)) throw passwordIsEmail();

  customer.passwordHash = await hashPassword(password);
  customer.passwordSetAt = new Date();
  customer.passwordReset = undefined;
  customer.emailVerifiedAt ??= new Date(); // the link reached their inbox
  customer.lastSignInAt = new Date();
  await withTransaction(async (session) => {
    await customer.save({ session });
    await endSessions(customer._id, { session });
    await lockout.clear(customer.email, { session });
  });
  return customer;
}

/**
 * "Continue with Google": signs in the account with this Google id or
 * email, or makes a new one. Google has checked the email, so an existing
 * account with it is linked.
 *
 * Linking guards against a trap: someone could sign up first with another
 * person's email and a password of their own, then wait. If that account's
 * email was never proved, its password is removed and every device signed
 * out the moment the real owner arrives through Google; the owner can set a
 * password of their own afterwards.
 */
export async function googleSignIn({ credential }) {
  const google = await verifyGoogleCredential(credential);
  if (!google.emailVerified) {
    throw AppError.unauthorized('GOOGLE_EMAIL_UNVERIFIED', 'This Google email is not verified');
  }

  const customer =
    (await Customer.findOne({ googleId: google.googleId })) ??
    (await Customer.findOne({ email: google.email }).select('+passwordHash'));

  if (!customer) {
    try {
      return await Customer.create({
        name: google.name.slice(0, 60),
        email: google.email,
        googleId: google.googleId,
        emailVerifiedAt: new Date(),
        lastSignInAt: new Date(),
      });
    } catch (err) {
      // The same person pressed the button twice at once.
      if (err?.code !== 11000) throw err;
      return Customer.findOne({ email: google.email });
    }
  }

  if (customer.status !== 'active') throw blocked();
  customer.lastSignInAt = new Date();
  if (customer.googleId) {
    await customer.save();
    return customer;
  }

  const unproved = !customer.emailVerifiedAt;
  customer.googleId = google.googleId;
  customer.emailVerifiedAt = new Date();
  if (unproved && customer.passwordHash) {
    customer.passwordHash = undefined;
    customer.passwordSetAt = undefined;
    customer.passwordReset = undefined;
  }
  await withTransaction(async (session) => {
    await customer.save({ session });
    if (unproved) await endSessions(customer._id, { session });
  });
  return customer;
}

/**
 * Emails the "confirm your email" link and code (after sign-up, or when the
 * shopper asks). A mail problem never fails a sign-up; a shopper who asked
 * and is waiting for the code is told (VERIFY_EMAIL_NOT_SENT) and may ask
 * again at once. Throws VERIFY_EMAIL_TOO_SOON within a minute of the last.
 */
export async function sendEmailVerification(customer, { resend = false } = {}) {
  if (customer.emailVerifiedAt) return { sent: false, verified: true };
  const last = customer.emailVerify?.sentAt;
  const wait = last ? VERIFY_EVERY_MS - (Date.now() - last.getTime()) : 0;
  if (wait > 0) {
    if (!resend) return { sent: false };
    throw AppError.tooManyRequests('VERIFY_EMAIL_TOO_SOON', 'Wait a minute before asking again', {
      params: { count: Math.ceil(wait / 1000) },
    });
  }

  const token = newToken();
  const code = newCode();
  customer.emailVerify = {
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + VERIFY_HOURS * 3_600_000),
    codeHash: hashCode(code, customer.id),
    codeExpiresAt: new Date(Date.now() + CODE_MINUTES * 60_000),
    codeTries: 0,
    sentAt: new Date(),
  };
  await customer.save();
  try {
    await sendVerifyEmail({
      to: customer.email,
      name: customer.name,
      token,
      hours: VERIFY_HOURS,
      code,
      minutes: CODE_MINUTES,
    });
  } catch (err) {
    logger.error({ err, customerId: customer.id }, 'Verify email failed');
    if (resend) {
      customer.emailVerify = undefined;
      await customer.save();
      throw new AppError(502, 'VERIFY_EMAIL_NOT_SENT', 'The email could not be sent');
    }
  }
  return { sent: true };
}

/** The link from the email: marks the email as the shopper's. Works signed in or out. */
export async function verifyEmail({ token }) {
  const customer = await Customer.findOne({
    'emailVerify.tokenHash': hashToken(token),
    'emailVerify.expiresAt': mongoose.trusted({ $gt: new Date() }),
    status: 'active',
  });
  if (!customer) {
    throw AppError.badRequest('VERIFY_LINK_INVALID', 'This link is used or expired');
  }
  customer.emailVerifiedAt ??= new Date();
  customer.emailVerify = undefined;
  await customer.save();
  return customer;
}

/**
 * The 6-digit code from the email, typed while signed in. Each try is counted
 * before the code is compared, so tries sent at the same moment can't get past
 * the limit; after 5 wrong ones only a new email helps.
 */
export async function verifyEmailCode(customer, { code }) {
  if (customer.emailVerifiedAt) return customer;
  const tried = await Customer.findOneAndUpdate(
    {
      _id: customer._id,
      'emailVerify.codeExpiresAt': mongoose.trusted({ $gt: new Date() }),
      'emailVerify.codeTries': mongoose.trusted({ $lt: CODE_TRIES }),
    },
    { $inc: { 'emailVerify.codeTries': 1 } },
    { returnDocument: 'after' },
  ).select('+emailVerify.codeHash');
  if (!tried?.emailVerify?.codeHash) {
    throw AppError.badRequest('VERIFY_CODE_EXPIRED', 'Ask for a new code', { field: 'code' });
  }
  if (tried.emailVerify.codeHash !== hashCode(code, customer.id)) {
    throw AppError.badRequest('VERIFY_CODE_WRONG', 'This code is not right', { field: 'code' });
  }
  tried.emailVerifiedAt = new Date();
  tried.emailVerify = undefined;
  await tried.save();
  return tried;
}
