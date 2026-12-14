import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { hashToken, newToken } from '../../utils/crypto.js';
import { CustomerSession } from './customerSession.model.js';

/** Shoppers stay signed in for 30 days after they last used the shop. */
export const SESSION_DAYS = 30;
export const CUSTOMER_COOKIE = 'vs_session';
const SESSION_MS = SESSION_DAYS * 86_400_000;
/** Once a day is enough to move the 30 days on. */
const EXTEND_EVERY_MS = 86_400_000;

// Sent to the whole API (the bag and orders will need it too), never to the
// website itself, and JavaScript on the page can't read it.
const cookieOptions = () => ({
  httpOnly: true,
  secure: env.cookie.secure,
  sameSite: env.cookie.sameSite,
  path: env.apiPrefix,
});

const setCookie = (res, token, expiresAt) =>
  res.cookie(CUSTOMER_COOKIE, token, { ...cookieOptions(), expires: expiresAt });

export async function createSession(res, req, customerId) {
  const token = newToken();
  const session = await CustomerSession.create({
    tokenHash: hashToken(token),
    customer: customerId,
    expiresAt: new Date(Date.now() + SESSION_MS),
    userAgent: req.get('user-agent')?.slice(0, 300),
    ip: req.ip?.slice(0, 64),
  });
  setCookie(res, token, session.expiresAt);
  return session;
}

export const clearSessionCookie = (res) => res.clearCookie(CUSTOMER_COOKIE, cookieOptions());

/** The live session for this request's cookie, or null. */
export function findSession(req) {
  const token = req.cookies?.[CUSTOMER_COOKIE];
  if (!token) return null;
  return CustomerSession.findOne({
    tokenHash: hashToken(token),
    expiresAt: mongoose.trusted({ $gt: new Date() }),
  });
}

/** Moves the 30 days on, at most once a day, for a shopper who keeps coming back. */
export async function extendSession(req, res, session) {
  if (Date.now() - session.lastUsedAt.getTime() < EXTEND_EVERY_MS) return;
  const expiresAt = new Date(Date.now() + SESSION_MS);
  await session.updateOne({ lastUsedAt: new Date(), expiresAt });
  setCookie(res, req.cookies[CUSTOMER_COOKIE], expiresAt);
}

/** Signs a shopper out everywhere, or everywhere but this device (keep). */
export const endSessions = (customerId, { keep, session } = {}) =>
  CustomerSession.deleteMany(
    { customer: customerId, ...(keep && { _id: mongoose.trusted({ $ne: keep }) }) },
    { session },
  );
