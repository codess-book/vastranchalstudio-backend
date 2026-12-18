import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../../config/permissions.js';
import { requirePermission } from '../../middlewares/requirePermission.js';
import { validate } from '../../middlewares/validate.js';
import { sendSuccess } from '../../utils/response.js';
import { objectId, pageQuery } from '../../utils/schemas.js';
import * as reviews from './reviews.service.js';

const STATUSES = ['pending', 'approved', 'rejected'];

/** /admin/reviews: approve or reject shoppers' reviews (people who manage products). */
export const adminReviewsRouter = Router();
adminReviewsRouter.use(requirePermission(PERMISSIONS.PRODUCTS));

adminReviewsRouter.get(
  '/',
  validate({
    query: pageQuery.extend({
      status: z
        .enum([...STATUSES, ''])
        .catch('pending')
        .default('pending'),
    }),
  }),
  async (req, res) => {
    sendSuccess(res, { data: await reviews.listReviews(req.query) });
  },
);

adminReviewsRouter.put(
  '/:id',
  validate({
    params: z.object({ id: objectId }),
    body: z.object({ status: z.enum(STATUSES, { error: 'INVALID_VALUE' }) }),
  }),
  async (req, res) => {
    sendSuccess(res, { data: await reviews.setReviewStatus(req, req.params.id, req.body) });
  },
);
