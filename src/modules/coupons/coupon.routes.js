import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../../config/permissions.js';
import { requirePermission } from '../../middlewares/requirePermission.js';
import { validate } from '../../middlewares/validate.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import { objectId } from '../../utils/schemas.js';
import { couponBody, couponListQuery } from './coupon.schemas.js';
import * as coupons from './coupon.service.js';

/** /admin/coupons: discount codes, for people who may manage them. */
export const couponRouter = Router();
couponRouter.use(requirePermission(PERMISSIONS.COUPONS));

const byId = validate({ params: z.object({ id: objectId }) });

couponRouter.get('/', validate({ query: couponListQuery }), async (req, res) => {
  sendSuccess(res, { data: await coupons.listCoupons(req, req.query) });
});

couponRouter.get('/:id', byId, async (req, res) => {
  sendSuccess(res, { data: await coupons.getCoupon(req, req.params.id) });
});

couponRouter.post('/', validate({ body: couponBody }), async (req, res) => {
  sendCreated(res, await coupons.createCoupon(req, req.body));
});

couponRouter.put('/:id', byId, validate({ body: couponBody }), async (req, res) => {
  sendSuccess(res, { data: await coupons.updateCoupon(req, req.params.id, req.body) });
});

couponRouter.delete('/:id', byId, async (req, res) => {
  sendSuccess(res, { data: await coupons.deleteCoupon(req, req.params.id) });
});
