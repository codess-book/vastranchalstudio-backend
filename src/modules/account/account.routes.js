import { Router } from 'express';
import { authLimiter, codeLimiter, loginLimiter } from '../../middlewares/rateLimiter.js';
import { loadCustomer, requireCustomer } from '../../middlewares/requireCustomer.js';
import { shopOrigin } from '../../middlewares/shopOrigin.js';
import { validate } from '../../middlewares/validate.js';
import { shopperOrdersRouter } from '../orders/orders.routes.js';
import { deleteAccount } from './accountDeletion.js';
import { shopperReturnsRouter } from '../returns/returns.routes.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import * as schemas from './account.schemas.js';
import * as account from './account.service.js';
import * as addresses from './addresses.service.js';
import { clearSessionCookie, createSession } from './customerSession.js';
import * as wishlist from './wishlist.service.js';

/**
 * Everything under /api/v1/account: a shopper's sign-up, sign-in, profile,
 * checkout and orders, addresses and wishlist. Only the shop website may call it (shopOrigin).
 * The session lives in an httpOnly cookie (customerSession.js).
 */
export const accountRouter = Router();

accountRouter.use(shopOrigin, loadCustomer);

const signedIn = (customer) => ({ user: account.publicCustomer(customer) });

/** Signs this device in, ending the session it had (another account's, say). */
async function startSession(req, res, customer) {
  if (req.customerSession) await req.customerSession.deleteOne();
  await createSession(res, req, customer._id);
}

// ── Signing up and in ───────────────────────────────────────────────────────

accountRouter.post(
  '/register',
  authLimiter,
  validate({ body: schemas.registerBody }),
  async (req, res) => {
    const customer = await account.register(req.body);
    await startSession(req, res, customer);
    await account.sendEmailVerification(customer);
    sendCreated(res, signedIn(customer));
  },
);

accountRouter.post(
  '/login',
  loginLimiter,
  validate({ body: schemas.loginBody }),
  async (req, res) => {
    const customer = await account.checkPassword(req.body);
    await startSession(req, res, customer);
    sendSuccess(res, { data: signedIn(customer) });
  },
);

accountRouter.post(
  '/google',
  loginLimiter,
  validate({ body: schemas.googleBody }),
  async (req, res) => {
    const customer = await account.googleSignIn(req.body);
    await startSession(req, res, customer);
    sendSuccess(res, { data: signedIn(customer) });
  },
);

accountRouter.post('/logout', async (req, res) => {
  if (req.customerSession) await req.customerSession.deleteOne();
  clearSessionCookie(res);
  sendSuccess(res, { data: { signedOut: true } });
});

accountRouter.post(
  '/password/forgot',
  authLimiter,
  validate({ body: schemas.forgotPasswordBody }),
  async (req, res) => {
    await account.requestPasswordReset(req.body);
    sendSuccess(res, { data: { sent: true } });
  },
);

// The link's token travels in the body, never the URL, so it stays out of logs.
accountRouter.post(
  '/password/reset',
  authLimiter,
  validate({ body: schemas.resetPasswordBody }),
  async (req, res) => {
    const customer = await account.resetPassword(req.body);
    await startSession(req, res, customer);
    sendSuccess(res, { data: signedIn(customer) });
  },
);

// From the emailed link; works on any device, signed in or not.
accountRouter.post(
  '/email/verify',
  authLimiter,
  validate({ body: schemas.verifyEmailBody }),
  async (req, res) => {
    const customer = await account.verifyEmail(req.body);
    const own = req.customer && String(req.customer._id) === String(customer._id);
    sendSuccess(res, {
      data: { verified: true, user: own ? account.publicCustomer(customer) : null },
    });
  },
);

/** Signed out is a normal answer here, not an error: the shop asks on every visit. */
accountRouter.get('/me', (req, res) => {
  sendSuccess(res, { data: { user: req.customer ? account.publicCustomer(req.customer) : null } });
});

// ── Signed in ───────────────────────────────────────────────────────────────

accountRouter.use(requireCustomer);

accountRouter.patch('/me', validate({ body: schemas.profileBody }), async (req, res) => {
  sendSuccess(res, { data: signedIn(await account.updateProfile(req.customer, req.body)) });
});

accountRouter.post('/me/email/verify', authLimiter, async (req, res) => {
  sendSuccess(res, {
    data: await account.sendEmailVerification(req.customer, { resend: true }),
  });
});

// The 6-digit code from the same email, typed at checkout or on the account page.
accountRouter.post(
  '/me/email/verify/code',
  codeLimiter,
  validate({ body: schemas.verifyCodeBody }),
  async (req, res) => {
    sendSuccess(res, { data: signedIn(await account.verifyEmailCode(req.customer, req.body)) });
  },
);

accountRouter.post(
  '/me/password',
  authLimiter,
  validate({ body: schemas.changePasswordBody }),
  async (req, res) => {
    sendSuccess(res, { data: signedIn(await account.changePassword(req, req.body)) });
  },
);

accountRouter.post(
  '/me/delete',
  authLimiter,
  validate({ body: schemas.deleteAccountBody }),
  async (req, res) => {
    const result = await deleteAccount(req, req.body);
    clearSessionCookie(res);
    sendSuccess(res, { data: result });
  },
);

// ── Checkout and orders (src/modules/orders) ──────────────────────────────

accountRouter.use(shopperOrdersRouter);
accountRouter.use(shopperReturnsRouter);

// ── Addresses ───────────────────────────────────────────────────────────────

const byAddress = validate({ params: schemas.addressParams });
const addressBody = validate({ body: schemas.addressBody });

accountRouter.get('/addresses', (req, res) => {
  sendSuccess(res, { data: addresses.listAddresses(req.customer) });
});

accountRouter.post('/addresses', addressBody, async (req, res) => {
  sendCreated(res, await addresses.addAddress(req.customer, req.body));
});

accountRouter.put('/addresses/:id', byAddress, addressBody, async (req, res) => {
  sendSuccess(res, {
    data: await addresses.updateAddress(req.customer, req.params.id, req.body),
  });
});

accountRouter.post('/addresses/:id/default', byAddress, async (req, res) => {
  sendSuccess(res, { data: await addresses.setDefaultAddress(req.customer, req.params.id) });
});

accountRouter.delete('/addresses/:id', byAddress, async (req, res) => {
  sendSuccess(res, { data: await addresses.removeAddress(req.customer, req.params.id) });
});

// ── Wishlist ────────────────────────────────────────────────────────────────

const bySlug = validate({ params: schemas.slugParams });

accountRouter.get('/wishlist', async (req, res) => {
  sendSuccess(res, { data: await wishlist.listWishlist(req.customer._id) });
});

accountRouter.post(
  '/wishlist/merge',
  validate({ body: schemas.mergeWishlistBody }),
  async (req, res) => {
    sendSuccess(res, { data: await wishlist.mergeWishlist(req.customer._id, req.body.slugs) });
  },
);

accountRouter.put('/wishlist/:slug', bySlug, async (req, res) => {
  sendSuccess(res, { data: await wishlist.addToWishlist(req.customer._id, req.params.slug) });
});

accountRouter.delete('/wishlist/:slug', bySlug, async (req, res) => {
  sendSuccess(res, { data: await wishlist.removeFromWishlist(req.customer._id, req.params.slug) });
});
