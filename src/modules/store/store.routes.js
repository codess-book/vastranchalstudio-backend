import { Router } from 'express';
import { env } from '../../config/env.js';
import { storeFormLimiter, trackLimiter } from '../../middlewares/rateLimiter.js';
import { validate } from '../../middlewares/validate.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import { trackOrder } from '../orders/order.service.js';
import { trackBody } from '../orders/orders.schemas.js';
import * as catalog from './catalog.service.js';
import * as content from './content.service.js';
import * as schemas from './store.schemas.js';
import * as seo from './seo.service.js';
import { pincodeInfo } from './pincode.service.js';
import * as info from './storeInfo.service.js';

const bySlug = validate({ params: schemas.slugParams });

/** /store: what the shop website reads. Public, no sign-in. */
export const storeRouter = Router();

// For search engines and link previews (the shop's host forwards /sitemap.xml,
// /robots.txt and link-preview bots on /products/:slug here).
storeRouter.get('/sitemap.xml', async (_req, res) => {
  res
    .type('application/xml')
    .set('Cache-Control', 'public, max-age=3600')
    .send(await seo.sitemap());
});
storeRouter.get('/robots.txt', (_req, res) => {
  res.type('text/plain').set('Cache-Control', 'public, max-age=86400').send(seo.robots());
});
storeRouter.get('/share/products/:slug', bySlug, async (req, res) => {
  const html = await seo.productShare(req.params.slug);
  if (!html)
    return res.redirect(302, `${env.clientUrl}/products/${encodeURIComponent(req.params.slug)}`);
  res.type('html').set('Cache-Control', 'public, max-age=600').send(html);
});

storeRouter.get('/settings', async (_req, res) => {
  sendSuccess(res, { data: await info.storeSettings() });
});

// City and state for the address form.
storeRouter.get(
  '/pincodes/:pincode',
  validate({ params: schemas.pincodeParams }),
  async (req, res) => {
    sendSuccess(res, { data: await pincodeInfo(req.params.pincode) });
  },
);

storeRouter.get('/coupons', async (_req, res) => {
  sendSuccess(res, { data: await info.bagCoupons() });
});

storeRouter.post(
  '/coupons/check',
  storeFormLimiter,
  validate({ body: schemas.couponCheckBody }),
  async (req, res) => {
    sendSuccess(res, { data: await info.checkCoupon(req.body) });
  },
);

// Order tracking without signing in: order number + delivery phone.
storeRouter.post('/orders/track', trackLimiter, validate({ body: trackBody }), async (req, res) => {
  sendSuccess(res, { data: await trackOrder(req.body) });
});

storeRouter.get('/home', async (_req, res) => {
  sendSuccess(res, { data: await content.storeHome() });
});

storeRouter.get('/reels', async (_req, res) => {
  sendSuccess(res, { data: await content.storeReels() });
});

storeRouter.get('/pages/:slug', bySlug, async (req, res) => {
  sendSuccess(res, { data: await content.storePage(req.params.slug) });
});

storeRouter.get('/categories', async (_req, res) => {
  sendSuccess(res, { data: await catalog.storeCategories() });
});

storeRouter.get(
  '/collections/:slug/products',
  bySlug,
  validate({ query: schemas.listingQuery }),
  async (req, res) => {
    sendSuccess(res, await catalog.collectionProducts(req.params.slug, req.query));
  },
);

storeRouter.get('/search/suggest', validate({ query: schemas.suggestQuery }), async (req, res) => {
  sendSuccess(res, { data: await catalog.suggest(req.query.q) });
});

storeRouter.get('/search', validate({ query: schemas.searchQuery }), async (req, res) => {
  sendSuccess(res, await catalog.search(req.query));
});

storeRouter.get('/products/:slug', bySlug, async (req, res) => {
  sendSuccess(res, { data: await catalog.productPage(req.params.slug) });
});

storeRouter.get(
  '/products/:slug/reviews',
  bySlug,
  validate({ query: schemas.reviewsQuery }),
  async (req, res) => {
    sendSuccess(res, await catalog.productReviews(req.params.slug, req.query));
  },
);

storeRouter.post(
  '/products/:slug/reviews',
  storeFormLimiter,
  bySlug,
  validate({ body: schemas.reviewBody }),
  async (req, res) => {
    sendCreated(res, await catalog.submitReview(req.params.slug, req.body));
  },
);

storeRouter.post(
  '/products/:slug/stock-alerts',
  storeFormLimiter,
  bySlug,
  validate({ body: schemas.stockAlertBody }),
  async (req, res) => {
    sendCreated(res, await catalog.subscribeStockAlert(req.params.slug, req.body));
  },
);
