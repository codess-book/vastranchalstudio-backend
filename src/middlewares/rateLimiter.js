import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

const options = {
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) => next(AppError.tooManyRequests()),
  // Tests make many requests from one address; the limits are the library's job.
  skip: () => env.isTest,
};

const FIFTEEN_MINUTES = 15 * 60 * 1000;

/** Applied to every shop route, per address (the admin has its own, below). */
export const apiLimiter = rateLimit({
  ...options,
  windowMs: FIFTEEN_MINUTES,
  limit: 300,
  skip: (req) => env.isTest || req.path.startsWith('/admin/'),
});

/**
 * The admin, per address. Higher, because a whole team often works from one
 * shop connection, and each open admin tab checks the bell, the order list
 * and the dashboard by itself (about 60 requests per tab per 15 minutes).
 * Still low enough that nobody can hammer the sign-in checks.
 */
export const adminLimiter = rateLimit({ ...options, windowMs: FIFTEEN_MINUTES, limit: 2000 });

/** Password, invite and OTP routes, per address. */
export const authLimiter = rateLimit({ ...options, windowMs: FIFTEEN_MINUTES, limit: 10 });

/** Typing an emailed code, per address (each code also stops after 5 wrong tries). */
export const codeLimiter = rateLimit({ ...options, windowMs: FIFTEEN_MINUTES, limit: 30 });

/**
 * Sign-in, per address: only failed tries count, so a shop where several
 * people sign in from one connection is never blocked by its own team.
 * (Each email also locks after 5 wrong passwords.)
 */
export const loginLimiter = rateLimit({
  ...options,
  windowMs: FIFTEEN_MINUTES,
  limit: 20,
  skipSuccessfulRequests: true,
});

/**
 * Placing and cancelling orders, per address. Generous for a real shopper
 * (a few tries at checkout), tight for scripts that would hold stock.
 */
export const orderLimiter = rateLimit({ ...options, windowMs: FIFTEEN_MINUTES, limit: 20 });

/**
 * Order tracking without signing in, per address: order number + phone,
 * so guessing either is slow.
 */
export const trackLimiter = rateLimit({ ...options, windowMs: FIFTEEN_MINUTES, limit: 10 });

/** Forms shoppers send without an account (reviews, back-in-stock alerts), per address. */
export const storeFormLimiter = rateLimit({ ...options, windowMs: FIFTEEN_MINUTES, limit: 20 });
