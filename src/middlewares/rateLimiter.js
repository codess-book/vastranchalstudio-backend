import { rateLimit } from 'express-rate-limit';
import { AppError } from '../utils/AppError.js';

const options = {
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) => next(AppError.tooManyRequests()),
};

/** Applied to every API route. */
export const apiLimiter = rateLimit({
  ...options,
  windowMs: 15 * 60 * 1000,
  limit: 300,
});

/** Stricter limit for login, OTP and password routes (used from step 3). */
export const authLimiter = rateLimit({
  ...options,
  windowMs: 15 * 60 * 1000,
  limit: 10,
});
