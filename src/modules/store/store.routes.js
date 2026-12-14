import { Router } from 'express';
import { storeFormLimiter } from '../../middlewares/rateLimiter.js';
import { validate } from '../../middlewares/validate.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import * as catalog from './catalog.service.js';
import * as content from './content.service.js';
import * as schemas from './store.schemas.js';

const bySlug = validate({ params: schemas.slugParams });

/** /store: what the shop website reads. Public, no sign-in. */
export const storeRouter = Router();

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
