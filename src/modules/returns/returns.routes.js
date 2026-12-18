import { Router } from 'express';
import { PERMISSIONS } from '../../config/permissions.js';
import { orderLimiter } from '../../middlewares/rateLimiter.js';
import { requirePermission } from '../../middlewares/requirePermission.js';
import { validate } from '../../middlewares/validate.js';
import { signUpload } from '../../services/media/index.js';
import { MediaUpload } from '../../services/media/upload.model.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import { orderParams } from '../orders/orders.schemas.js';
import { getMyOrder } from '../orders/order.service.js';
import * as returns from './return.service.js';
import * as schemas from './returns.schemas.js';

/**
 * The shopper's returns, inside the account router (signed in, shop origin):
 *   POST /returns/photos/sign            permission to upload one photo
 *   POST /orders/:number/returns         ask to return pieces of a delivered order
 *   POST /returns/:number/withdraw       take a request back before the pickup
 */
export const shopperReturnsRouter = Router();

shopperReturnsRouter.post('/returns/photos/sign', orderLimiter, async (req, res) => {
  const { publicId, ...upload } = signUpload({ kind: 'image', purpose: 'returns' });
  // Remembered, so it's removed if the request is never sent (media cleanup).
  await MediaUpload.create({ publicId, kind: 'image' });
  sendSuccess(res, { data: upload });
});

shopperReturnsRouter.post(
  '/orders/:number/returns',
  orderLimiter,
  validate({ params: orderParams, body: schemas.requestReturnBody }),
  async (req, res) => {
    await returns.requestReturn(req.customer, req.params.number, req.body);
    sendCreated(res, await getMyOrder(req.customer, req.params.number));
  },
);

shopperReturnsRouter.post(
  '/returns/:number/withdraw',
  orderLimiter,
  validate({ params: schemas.returnParams }),
  async (req, res) => {
    const r = await returns.withdrawReturn(req.customer, req.params.number);
    sendSuccess(res, { data: await getMyOrder(req.customer, r.order.number) });
  },
);

/** /admin/returns: for team members who handle returns. */
export const adminReturnsRouter = Router();
adminReturnsRouter.use(requirePermission(PERMISSIONS.RETURNS));

const byNumber = validate({ params: schemas.returnParams });

adminReturnsRouter.get('/', validate({ query: schemas.returnListQuery }), async (req, res) => {
  sendSuccess(res, { data: await returns.listReturns(req.query) });
});

adminReturnsRouter.get('/:number', byNumber, async (req, res) => {
  sendSuccess(res, { data: await returns.getReturn(req.params.number) });
});

adminReturnsRouter.post('/:number/approve', byNumber, async (req, res) => {
  sendSuccess(res, { data: await returns.approve(req, req.params.number) });
});

adminReturnsRouter.post('/:number/picked-up', byNumber, async (req, res) => {
  sendSuccess(res, { data: await returns.markPickedUp(req, req.params.number) });
});

adminReturnsRouter.post(
  '/:number/complete',
  byNumber,
  validate({ body: schemas.completeBody }),
  async (req, res) => {
    sendSuccess(res, { data: await returns.complete(req, req.params.number, req.body) });
  },
);

adminReturnsRouter.post(
  '/:number/refunded-outside',
  byNumber,
  validate({ body: schemas.outsideRefundBody }),
  async (req, res) => {
    sendSuccess(res, {
      data: await returns.refundedOutside(req, req.params.number, req.body),
    });
  },
);

adminReturnsRouter.post(
  '/:number/reject',
  byNumber,
  validate({ body: schemas.rejectBody }),
  async (req, res) => {
    sendSuccess(res, { data: await returns.reject(req, req.params.number, req.body) });
  },
);
