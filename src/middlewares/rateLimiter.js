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

/** Applied to every API route. */
export const apiLimiter = rateLimit({ ...options, windowMs: FIFTEEN_MINUTES, limit: 300 });

/** Password, invite and OTP routes, per address. */
export const authLimiter = rateLimit({ ...options, windowMs: FIFTEEN_MINUTES, limit: 10 });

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

/** Forms shoppers send without an account (reviews, back-in-stock alerts), per address. */
export const storeFormLimiter = rateLimit({ ...options, windowMs: FIFTEEN_MINUTES, limit: 20 });
