import { Router } from 'express';
import { PERMISSIONS } from '../../config/permissions.js';
import { requirePermission } from '../../middlewares/requirePermission.js';
import { validate } from '../../middlewares/validate.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import * as schemas from './category.schemas.js';
import * as categories from './category.service.js';

/**
 * /admin/categories. Anyone on the team may read the list (screens show
 * category names); changing it needs the categories permission.
 */
export const categoryRouter = Router();
const canEdit = requirePermission(PERMISSIONS.CATEGORIES);

categoryRouter.get('/', async (_req, res) => {
  sendSuccess(res, { data: await categories.listCategories() });
});

categoryRouter.get(
  '/:id',
  canEdit,
  validate({ params: schemas.categoryParams }),
  async (req, res) => {
    sendSuccess(res, { data: await categories.getCategory(req.params.id) });
  },
);

categoryRouter.post('/', canEdit, validate({ body: schemas.newCategoryBody }), async (req, res) => {
  sendCreated(res, await categories.createCategory(req, req.body));
});

categoryRouter.put(
  '/:id',
  canEdit,
  validate({ params: schemas.categoryParams, body: schemas.categoryBody }),
  async (req, res) => {
    sendSuccess(res, { data: await categories.updateCategory(req, req.params.id, req.body) });
  },
);

categoryRouter.post(
  '/:id/move',
  canEdit,
  validate({ params: schemas.categoryParams, body: schemas.moveBody }),
  async (req, res) => {
    sendSuccess(res, { data: await categories.moveCategory(req, req.params.id, req.body.by) });
  },
);

categoryRouter.delete(
  '/:id',
  canEdit,
  validate({ params: schemas.categoryParams }),
  async (req, res) => {
    sendSuccess(res, { data: await categories.deleteCategory(req, req.params.id) });
  },
);
