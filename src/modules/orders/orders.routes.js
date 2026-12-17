import { Router } from 'express';
import { orderLimiter } from '../../middlewares/rateLimiter.js';
import { validate } from '../../middlewares/validate.js';
import { AppError } from '../../utils/AppError.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import * as payments from '../payments/payment.service.js';
import * as orders from './order.service.js';
import * as schemas from './orders.schemas.js';

/**
 * A signed-in shopper's checkout and orders. Mounted inside the account
 * router (/api/v1/account), after its shop-origin and sign-in checks:
 *   POST /checkout/quote            the bag priced by the server
 *   POST /orders                    place an order (Idempotency-Key header)
 *   GET  /orders                    my orders, newest first
 *   GET  /orders/:number            one of my orders
 *   POST /orders/:number/cancel     cancel before it ships
 *   POST /orders/:number/payment         reopen Razorpay for an unpaid order
 *   POST /orders/:number/payment/verify  Razorpay's answer from the browser
 *   POST /orders/:number/payment/cancel  stop paying: the pieces go back now
 */
export const shopperOrdersRouter = Router();

shopperOrdersRouter.post(
  '/checkout/quote',
  validate({ body: schemas.quoteBody }),
  async (req, res) => {
    sendSuccess(res, { data: await orders.quote(req.customer, req.body) });
  },
);

shopperOrdersRouter.post(
  '/orders',
  orderLimiter,
  validate({ body: schemas.placeOrderBody }),
  async (req, res) => {
    const key = schemas.idempotencyKey.safeParse(req.get('Idempotency-Key') || undefined);
    if (!key.success) {
      throw AppError.badRequest('IDEMPOTENCY_KEY_INVALID', 'Invalid Idempotency-Key header');
    }
    const { order, created } = await orders.placeOrder(req.customer, req.body, key.data);
    const data = await orders.placedView(req.customer, order);
    if (created) sendCreated(res, data);
    else sendSuccess(res, { data });
  },
);

shopperOrdersRouter.get('/orders', validate({ query: schemas.myOrdersQuery }), async (req, res) => {
  sendSuccess(res, { data: await orders.listMyOrders(req.customer, req.query) });
});

const byNumber = validate({ params: schemas.orderParams });

shopperOrdersRouter.get('/orders/:number', byNumber, async (req, res) => {
  sendSuccess(res, { data: await orders.getMyOrder(req.customer, req.params.number) });
});

shopperOrdersRouter.post(
  '/orders/:number/cancel',
  orderLimiter,
  byNumber,
  validate({ body: schemas.cancelBody }),
  async (req, res) => {
    sendSuccess(res, {
      data: await orders.cancelMyOrder(req.customer, req.params.number, req.body),
    });
  },
);

shopperOrdersRouter.post('/orders/:number/payment', orderLimiter, byNumber, async (req, res) => {
  sendSuccess(res, {
    data: { checkout: await payments.resumePayment(req.customer, req.params.number) },
  });
});

shopperOrdersRouter.post(
  '/orders/:number/payment/verify',
  orderLimiter,
  byNumber,
  validate({ body: schemas.verifyPaymentBody }),
  async (req, res) => {
    await payments.confirmPayment(req.customer, req.params.number, req.body);
    sendSuccess(res, { data: await orders.getMyOrder(req.customer, req.params.number) });
  },
);

shopperOrdersRouter.post(
  '/orders/:number/payment/cancel',
  orderLimiter,
  byNumber,
  async (req, res) => {
    sendSuccess(res, { data: await payments.abandonPayment(req.customer, req.params.number) });
  },
);
