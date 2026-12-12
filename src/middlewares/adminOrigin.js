import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Only the admin website may use admin routes from a browser.
 *  - A request from any other website (even the store) is refused, so a
 *    bug on another site can't read admin data with the team's cookie.
 *  - A change (POST, PATCH, DELETE) must say it comes from the admin, which
 *    browsers always do: this blocks cross-site request forgery.
 */
export function adminOrigin(req, _res, next) {
  const origin = req.get('origin');
  if (origin ? origin !== env.adminUrl : !SAFE_METHODS.has(req.method)) {
    throw AppError.forbidden('ORIGIN_NOT_ALLOWED', 'Admin requests must come from the admin site');
  }
  next();
}
