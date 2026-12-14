import { Customer } from '../modules/account/customer.model.js';
import {
  CUSTOMER_COOKIE,
  clearSessionCookie,
  extendSession,
  findSession,
} from '../modules/account/customerSession.js';
import { AppError } from '../utils/AppError.js';

/**
 * Reads the shopper behind this request's cookie, if any, and sets
 * req.customer (the full document) and req.customerSession. A cookie that
 * no longer works (expired, signed out elsewhere, account blocked) is
 * cleared. Never throws: for pages that work signed in or out.
 */
export async function loadCustomer(req, res, next) {
  const session = await findSession(req);
  if (!session) {
    if (req.cookies?.[CUSTOMER_COOKIE]) clearSessionCookie(res);
    return next();
  }

  const customer = await Customer.findById(session.customer);
  if (!customer || customer.status !== 'active') {
    await session.deleteOne();
    clearSessionCookie(res);
    return next();
  }

  req.customer = customer;
  req.customerSession = session;
  await extendSession(req, res, session);
  next();
}

/** For routes that need a signed-in shopper: run after loadCustomer. */
export function requireCustomer(req, _res, next) {
  if (!req.customer) throw AppError.unauthorized('SIGN_IN_REQUIRED', 'Please sign in');
  next();
}
