import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Account routes carry the shopper's cookie, so only the shop website may
 * use them from a browser (the same rule as adminOrigin, for the shop):
 *  - a request from any other website is refused;
 *  - a change (POST, PUT, PATCH, DELETE) must say it comes from the shop,
 *    which browsers always do: this blocks cross-site request forgery.
 */
export function shopOrigin(req, _res, next) {
  const origin = req.get('origin');
  if (origin ? origin !== env.clientUrl : !SAFE_METHODS.has(req.method)) {
    throw AppError.forbidden('ORIGIN_NOT_ALLOWED', 'Account requests must come from the shop');
  }
  next();
}
