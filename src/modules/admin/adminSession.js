import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { hashToken, newToken } from '../../utils/crypto.js';
import { AdminSession } from './adminSession.model.js';

export const SESSION_HOURS = 8;
export const REMEMBER_DAYS = 7;
export const ADMIN_COOKIE = 'vs_admin';

// The cookie is only sent to admin routes, never to the store's API.
const cookiePath = () => `${env.apiPrefix}/admin`;

const cookieOptions = () => ({
  httpOnly: true,
  secure: env.cookie.secure,
  sameSite: env.cookie.sameSite,
  path: cookiePath(),
});

export async function createSession(res, req, adminId, { remember = false } = {}) {
  const token = newToken();
  const ms = remember ? REMEMBER_DAYS * 86_400_000 : SESSION_HOURS * 3_600_000;
  const session = await AdminSession.create({
    tokenHash: hashToken(token),
    admin: adminId,
    remember,
    expiresAt: new Date(Date.now() + ms),
    userAgent: req.get('user-agent')?.slice(0, 300),
    ip: req.ip?.slice(0, 64),
  });
  // Without "remember me" it is a browser-session cookie; the server still
  // ends the session after SESSION_HOURS either way.
  res.cookie(ADMIN_COOKIE, token, { ...cookieOptions(), ...(remember && { maxAge: ms }) });
  return session;
}

export const clearSessionCookie = (res) => res.clearCookie(ADMIN_COOKIE, cookieOptions());

/** The live session for this request's cookie, or null. */
export function findSession(req) {
  const token = req.cookies?.[ADMIN_COOKIE];
  if (!token) return null;
  return AdminSession.findOne({
    tokenHash: hashToken(token),
    expiresAt: mongoose.trusted({ $gt: new Date() }),
  });
}

/** Signs a person out everywhere (password reset, sign-in turned off). */
export const endAllSessions = (adminId, { session } = {}) =>
  AdminSession.deleteMany({ admin: adminId }, { session });
