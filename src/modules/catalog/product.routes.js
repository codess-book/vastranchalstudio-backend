import { Router } from 'express';
import { can, PERMISSIONS } from '../../config/permissions.js';
import { requirePermission } from '../../middlewares/requirePermission.js';
import { validate } from '../../middlewares/validate.js';
import { AppError } from '../../utils/AppError.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import * as products from './product.service.js';
import * as schemas from './product.schemas.js';
import * as stock from './stock.service.js';

const canEdit = requirePermission(PERMISSIONS.PRODUCTS);
const byId = validate({ params: schemas.productParams });

/** /admin/products */
export const productRouter = Router();

// Pickers on website pages (banner links, reel tags) need live products too.
productRouter.get('/options', async (req, res) => {
  if (!can(req.admin, PERMISSIONS.PRODUCTS) && !can(req.admin, PERMISSIONS.CONTENT)) {
    throw AppError.forbidden();
  }
  sendSuccess(res, { data: await products.productOptions() });
});

productRouter.use(canEdit);

productRouter.get('/', validate({ query: schemas.productListQuery }), async (req, res) => {
  sendSuccess(res, { data: await products.listProducts(req.query) });
});

productRouter.get('/:id', byId, async (req, res) => {
  sendSuccess(res, { data: await products.getProduct(req.params.id) });
});

productRouter.post('/', validate({ body: schemas.productBody }), async (req, res) => {
  sendCreated(res, await products.saveProduct(req, null, req.body));
});

productRouter.put(
  '/:id',
  validate({ params: schemas.productParams, body: schemas.productBody }),
  async (req, res) => {
    sendSuccess(res, { data: await products.saveProduct(req, req.params.id, req.body) });
  },
);

productRouter.patch(
  '/:id/status',
  validate({ params: schemas.productParams, body: schemas.statusBody }),
  async (req, res) => {
    sendSuccess(res, { data: await products.setStatus(req, req.params.id, req.body.status) });
  },
);

productRouter.post('/:id/duplicate', byId, async (req, res) => {
  sendCreated(res, await products.duplicateProduct(req, req.params.id));
});

productRouter.put(
  '/:id/stock',
  validate({ params: schemas.productParams, body: schemas.sizeStockBody }),
  async (req, res) => {
    sendSuccess(res, { data: await stock.setSizeStock(req, req.params.id, req.body) });
  },
);

productRouter.delete('/:id', byId, async (req, res) => {
  sendSuccess(res, { data: await products.deleteProduct(req, req.params.id) });
});

/** /admin/stock and /admin/stock-alerts */
export const stockRouter = Router();

stockRouter.get(
  '/stock',
  canEdit,
  validate({ query: schemas.stockListQuery }),
  async (req, res) => {
    sendSuccess(res, { data: await stock.listStock(req.query) });
  },
);

stockRouter.post(
  '/stock-alerts/notify',
  validate({ body: schemas.notifyBody }),
  async (req, res) => {
    sendSuccess(res, { data: await stock.notifyWaiting(req, req.body) });
  },
);
