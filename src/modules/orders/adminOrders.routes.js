import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../../config/permissions.js';
import { requirePermission } from '../../middlewares/requirePermission.js';
import { validate } from '../../middlewares/validate.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import * as schemas from './adminOrders.schemas.js';
import * as orders from './adminOrders.service.js';
import { getDashboard, RANGES } from './dashboard.service.js';

/** /admin/orders: the team's order queues, for people who may handle orders. */
export const adminOrdersRouter = Router();
adminOrdersRouter.use(requirePermission(PERMISSIONS.ORDERS));

const byId = validate({ params: schemas.orderParams });

adminOrdersRouter.get('/', validate({ query: schemas.orderListQuery }), async (req, res) => {
  sendSuccess(res, { data: await orders.listOrders(req.query) });
});

// Before /:id so "status" is never read as an order id.
adminOrdersRouter.post('/status', validate({ body: schemas.bulkAdvanceBody }), async (req, res) => {
  sendSuccess(res, { data: await orders.advanceOrders(req, req.body) });
});

adminOrdersRouter.get('/:id', byId, async (req, res) => {
  sendSuccess(res, { data: await orders.getOrder(req, req.params.id) });
});

adminOrdersRouter.post(
  '/:id/status',
  byId,
  validate({ body: schemas.advanceBody }),
  async (req, res) => {
    sendSuccess(res, { data: await orders.advanceOrder(req, req.params.id, req.body) });
  },
);

adminOrdersRouter.post(
  '/:id/cancel',
  byId,
  validate({ body: schemas.adminCancelBody }),
  async (req, res) => {
    sendSuccess(res, { data: await orders.cancelOrder(req, req.params.id, req.body) });
  },
);

adminOrdersRouter.post(
  '/:id/refunded-outside',
  byId,
  validate({ body: schemas.outsideRefundBody }),
  async (req, res) => {
    sendSuccess(res, { data: await orders.refundedOutside(req, req.params.id, req.body) });
  },
);

adminOrdersRouter.post(
  '/:id/notes',
  byId,
  validate({ body: schemas.noteBody }),
  async (req, res) => {
    sendCreated(res, await orders.addOrderNote(req, req.params.id, req.body));
  },
);

/** /admin/dashboard?range=: the first page; money figures only for reports. */
export const dashboardRouter = Router();
dashboardRouter.use(requirePermission(PERMISSIONS.DASHBOARD));

const dashboardQuery = z.object({ range: z.enum(RANGES).catch('7d').default('7d') });

dashboardRouter.get('/', validate({ query: dashboardQuery }), async (req, res) => {
  sendSuccess(res, { data: await getDashboard(req, req.query) });
});
