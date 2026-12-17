import * as returns from '../returns/return.service.js';
import mongoose from 'mongoose';
import { logger } from '../../config/logger.js';
import { MAX_REFUND_ATTEMPTS, PAYMENT_HOLD_MINUTES } from '../../config/orders.js';
import { AppError } from '../../utils/AppError.js';
import { withTransaction } from '../../utils/transaction.js';
import { Order } from '../orders/order.model.js';
import { notifyTeam } from '../notifications/notification.service.js';
import { sendPaymentReturnedEmail } from '../orders/orderEmails.js';
import { announceOrder, returnStock, stockAlerts, takeStock } from '../orders/orderEffects.js';
import * as razorpay from './razorpay.js';

/**
 * Online payments (Razorpay), from checkout to refund.
 *
 *   1. Checkout saves the order as pending_payment and holds the stock for
 *      PAYMENT_HOLD_MINUTES. startPayment() opens a Razorpay order for
 *      exactly the order's total; the shop opens Razorpay's checkout on it.
 *   2. Razorpay answers the browser; confirmPayment() checks the signature,
 *      then asks Razorpay itself what was paid (the browser is never
 *      trusted with money). The webhook and the sweep reach the same
 *      settle() when the browser never comes back.
 *   3. settle() makes it a real order once: placed, paid, emails sent.
 *      A payment arriving after the hold ran out takes the stock again if
 *      it is still there, or is refunded in full. A second payment for the
 *      same order is refunded.
 *   4. Cancelled after paying: refundOrder() gives the money back; the
 *      sweep retries a refund that failed.
 */

const SYSTEM = { kind: 'system', id: null, name: '' };
const T = (q) => mongoose.trusted(q);

/** What the shop needs to open Razorpay's checkout (the secret never goes out). */
function checkoutFor(order) {
  return {
    keyId: razorpay.keyId(),
    gatewayOrderId: order.payment.gatewayOrderId,
    amount: razorpay.toPaise(order.totals.total),
    currency: 'INR',
    orderNumber: order.number,
    prefill: { name: order.contact.name, email: order.contact.email, contact: order.contact.phone },
    expiresAt: order.holdUntil,
  };
}

const paymentExpired = () =>
  AppError.conflict(
    'PAYMENT_EXPIRED',
    'This payment took too long and was stopped. Please place the order again.',
  );

/** Hold time for a new online order. */
export const holdUntil = (now = Date.now()) => new Date(now + PAYMENT_HOLD_MINUTES * 60_000);

/**
 * Gives back the stock of an online order that was never paid. Returns the
 * expired order, or null if it had already moved on (paid, or expired).
 */
export function expireOrder(orderId, note = '') {
  return withTransaction(async (session) => {
    const now = new Date();
    const updated = await Order.findOneAndUpdate(
      { _id: orderId, status: 'pending_payment', stockReturned: false },
      {
        $set: {
          status: 'expired',
          'payment.status': 'not_charged',
          stockReturned: true,
          holdUntil: null,
        },
        $push: { history: { status: 'expired', at: now, by: SYSTEM, note } },
      },
      { new: true, session },
    );
    if (updated) await returnStock(updated, session);
    return updated;
  });
}

/**
 * Opens (or reopens) the Razorpay order for an unpaid order. If Razorpay is
 * down the order is let go at once, so its stock is not held for nothing.
 */
export async function startPayment(order) {
  if (order.status !== 'pending_payment') {
    throw AppError.conflict('ORDER_ALREADY_PAID', 'This order is already paid');
  }
  if (order.holdUntil && order.holdUntil.getTime() <= Date.now()) throw paymentExpired();
  if (order.payment.gatewayOrderId) return checkoutFor(order);

  let gateway;
  try {
    gateway = await razorpay.createOrder({
      amount: order.totals.total,
      receipt: order.number,
      notes: { order: order.number },
    });
  } catch (err) {
    await expireOrder(order._id, 'payment service unavailable').catch((e) =>
      logger.error({ err: e, order: order.number }, 'Could not let go of an unpaid order'),
    );
    throw err;
  }
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: 'pending_payment', 'payment.gatewayOrderId': null },
    { $set: { 'payment.gatewayOrderId': gateway.id } },
    { new: true },
  );
  // Opened twice at once: use the one that was saved first.
  const current = updated ?? (await Order.findById(order._id));
  if (current?.status !== 'pending_payment' || !current.payment.gatewayOrderId) {
    throw paymentExpired();
  }
  return checkoutFor(current);
}

/** The shopper's own unpaid order, reopened (they closed Razorpay's window). */
export async function resumePayment(customer, number) {
  const order = await Order.findOne({ number, customer: customer._id });
  if (!order) throw AppError.notFound('ORDER_NOT_FOUND', 'Order not found');
  if (order.status === 'expired') throw paymentExpired();
  return startPayment(order);
}

/**
 * The shopper gives up on paying online (to choose COD, or change the bag):
 * the pieces go back at once instead of after the hold. If Razorpay already
 * has the money, the order is settled instead (never lose a payment).
 */
export async function abandonPayment(customer, number) {
  const order = await Order.findOne({ number, customer: customer._id });
  if (!order) throw AppError.notFound('ORDER_NOT_FOUND', 'Order not found');
  if (order.status !== 'pending_payment') return { released: false, status: order.status };
  if (order.payment.gatewayOrderId) {
    const attempts = await razorpay.fetchOrderPayments(order.payment.gatewayOrderId);
    const paid = attempts.find(
      (p) => ['captured', 'authorized'].includes(p.status) && matches(order, p),
    );
    if (paid) {
      const settled = await settle(order, paid);
      return { released: false, status: settled.status };
    }
  }
  await expireOrder(order._id, 'the shopper stopped paying');
  return { released: true, status: 'expired' };
}

/* ---------------- Settling a payment ---------------- */

/** Razorpay's payment is for this order, in full, in rupees. */
function matches(order, payment) {
  return (
    payment.order_id === order.payment.gatewayOrderId &&
    payment.amount === razorpay.toPaise(order.totals.total) &&
    payment.currency === 'INR'
  );
}

const paidSet = (payment, now) => ({
  'payment.status': 'paid',
  'payment.gatewayPaymentId': payment.id,
  'payment.channel': payment.method ?? null,
  'payment.paidAt': now,
  holdUntil: null,
});

/** The hold ran out before the money came: take the stock again, if it is there. */
function revive(order, payment) {
  return withTransaction(async (session) => {
    const now = new Date();
    const claimed = await Order.findOneAndUpdate(
      { _id: order._id, status: 'expired', stockReturned: true },
      {
        $set: { status: 'placed', stockReturned: false, ...paidSet(payment, now) },
        $push: { history: { status: 'placed', at: now, by: SYSTEM, note: 'paid after the hold' } },
      },
      { new: true, session },
    );
    if (!claimed) return null;
    const left = await takeStock(claimed.items, session);
    if (!left) {
      // Dropping the transaction undoes the claim too.
      throw Object.assign(new Error('sold out'), { soldOut: true });
    }
    return { claimed, left };
  })
    .then((result) => {
      if (!result) return null;
      stockAlerts(result.left);
      return result.claimed;
    })
    .catch((err) => {
      if (err.soldOut) return null;
      throw err;
    });
}

/**
 * Makes a captured Razorpay payment count, once, however many times it is
 * reported (browser, webhook, sweep). Returns the order as it is now.
 */
export async function settle(order, rawPayment) {
  let payment = rawPayment;
  if (!matches(order, payment)) {
    logger.error(
      { order: order.number, payment: payment.id, amount: payment.amount },
      'A Razorpay payment does not match its order: not counted',
    );
    return order;
  }
  if (payment.status === 'authorized') {
    payment = await razorpay.capturePayment(payment.id, order.totals.total);
  }
  if (payment.status !== 'captured') return order;

  const now = new Date();
  if (order.status === 'pending_payment') {
    const placed = await Order.findOneAndUpdate(
      { _id: order._id, status: 'pending_payment' },
      {
        $set: { status: 'placed', ...paidSet(payment, now) },
        $push: {
          history: {
            status: 'placed',
            at: now,
            by: { kind: 'customer', id: order.customer, name: order.contact.name },
            note: '',
          },
        },
      },
      { new: true },
    );
    if (placed) {
      announceOrder(placed);
      return placed;
    }
    // Moved on meanwhile (another report won, or the sweep expired it): look again.
    return settle(await Order.findById(order._id), payment);
  }

  if (order.payment.gatewayPaymentId === payment.id) return order; // already counted

  if (order.status === 'expired' && !order.payment.gatewayPaymentId) {
    const revived = await revive(order, payment);
    if (revived) {
      announceOrder(revived);
      return revived;
    }
    // Sold out meanwhile: the shopper gets every rupee back.
    const owed = await Order.findOneAndUpdate(
      { _id: order._id, status: 'expired', 'payment.gatewayPaymentId': null },
      {
        $set: {
          'payment.status': 'refund_due',
          'payment.gatewayPaymentId': payment.id,
          'payment.channel': payment.method ?? null,
          'payment.paidAt': now,
        },
      },
      { new: true },
    );
    if (owed) {
      logger.warn({ order: order.number }, 'Paid after the hold and sold out: refunding');
      await refundOrder(owed);
      notifyTeam('paid_sold_out', owed);
      sendPaymentReturnedEmail(owed).catch((err) =>
        logger.error({ err, order: order.number }, 'Refund email failed'),
      );
      return Order.findById(order._id);
    }
    return settle(await Order.findById(order._id), payment);
  }

  // A second payment for an order already paid (two tabs, a retry): give it back.
  logger.warn({ order: order.number, payment: payment.id }, 'Second payment for one order');
  await razorpay
    .refundPayment(payment.id, {
      amount: order.totals.total,
      receipt: `${order.number}-extra`,
      notes: { order: order.number, reason: 'paid twice' },
    })
    .catch((err) =>
      logger.error(
        { err, order: order.number, payment: payment.id },
        'Could not refund a second payment',
      ),
    );
  return order;
}

/**
 * POST /account/orders/:number/payment/verify: the browser's answer from
 * Razorpay's checkout. The signature proves it came from Razorpay for this
 * order; the amount comes from Razorpay itself, never from the browser.
 */
export async function confirmPayment(customer, number, { paymentId, gatewayOrderId, signature }) {
  const order = await Order.findOne({ number, customer: customer._id });
  if (!order) throw AppError.notFound('ORDER_NOT_FOUND', 'Order not found');
  const genuine =
    gatewayOrderId === order.payment.gatewayOrderId &&
    razorpay.checkoutSignatureOk({ gatewayOrderId, paymentId, signature });
  if (!genuine) {
    logger.warn({ order: number }, 'Payment answer with a wrong signature');
    throw AppError.badRequest('PAYMENT_NOT_VERIFIED', 'This payment could not be verified');
  }
  const settled = await settle(order, await razorpay.fetchPayment(paymentId));
  if (settled.payment.status !== 'paid' || settled.payment.gatewayPaymentId !== paymentId) {
    if (settled.payment.status === 'refund_due' || settled.payment.status === 'refunded') {
      throw AppError.conflict(
        'PAYMENT_REFUNDED_SOLD_OUT',
        'The pieces sold out while you were paying. Your money is on its way back.',
      );
    }
    throw AppError.unprocessable('PAYMENT_NOT_COMPLETE', 'The payment is not complete yet');
  }
  return settled;
}

/* ---------------- Webhook ---------------- */

/**
 * POST /payments/razorpay/webhook. The signature is checked by the route;
 * this only acts. Safe to receive twice or out of order.
 */
export async function handleWebhook(event) {
  const payment = event?.payload?.payment?.entity;
  const refund = event?.payload?.refund?.entity;

  switch (event?.event) {
    case 'payment.captured':
    case 'payment.authorized':
    case 'order.paid': {
      if (!payment?.order_id) return 'ignored';
      const order = await Order.findOne({ 'payment.gatewayOrderId': payment.order_id });
      if (!order) return 'unknown order';
      await settle(order, payment);
      return 'settled';
    }
    case 'refund.processed':
    case 'refund.failed': {
      if (!refund?.id) return 'ignored';
      const done = event.event === 'refund.processed';
      const updated = await Order.findOneAndUpdate(
        { 'payment.refund.id': refund.id },
        {
          $set: done
            ? {
                'payment.status': 'refunded',
                'payment.refund.status': 'processed',
                'payment.refund.doneAt': new Date(),
              }
            : // Cleared so the sweep tries again (it counts the attempts).
              { 'payment.refund.status': 'failed', 'payment.refund.id': null },
        },
        { new: true },
      );
      // Not an order's full refund: maybe a returned piece's.
      if (!updated) return returns.onRefundEvent(refund.id, done);
      if (!done) {
        logger.error({ order: updated.number }, 'A refund failed at Razorpay');
        if (updated.payment.refund.attempts >= MAX_REFUND_ATTEMPTS) {
          notifyTeam('refund_failed', updated);
        }
      }
      return done ? 'refunded' : 'refund failed';
    }
    default:
      // payment.failed and the rest: the shopper can try again until the hold ends.
      return 'ignored';
  }
}

/* ---------------- Refunds ---------------- */

/**
 * Sends the money of a paid-then-cancelled order back, in full, once.
 * Claims the order first, so two calls never refund twice. A failure is
 * logged and left for the sweep. Never throws.
 */
export async function refundOrder(order) {
  if (order.payment.method !== 'online' || order.payment.status !== 'refund_due') return order;
  if (!order.payment.gatewayPaymentId) return order;
  const STALE = new Date(Date.now() - 10 * 60_000);
  const claimed = await Order.findOneAndUpdate(
    {
      _id: order._id,
      'payment.status': 'refund_due',
      'payment.refund.id': null,
      'payment.refund.attempts': T({ $lt: MAX_REFUND_ATTEMPTS }),
      $or: [
        { 'payment.refund.startedAt': null },
        { 'payment.refund.startedAt': T({ $lt: STALE }) },
      ],
    },
    { $set: { 'payment.refund.startedAt': new Date() }, $inc: { 'payment.refund.attempts': 1 } },
    { new: true },
  );
  if (!claimed) return order;
  try {
    const refund = await razorpay.refundPayment(claimed.payment.gatewayPaymentId, {
      amount: claimed.totals.total,
      receipt: claimed.number,
      notes: { order: claimed.number },
    });
    const done = refund.status === 'processed';
    return await Order.findByIdAndUpdate(
      claimed._id,
      {
        $set: {
          'payment.refund.id': refund.id,
          'payment.refund.status': refund.status,
          'payment.refund.startedAt': null,
          ...(done && { 'payment.status': 'refunded', 'payment.refund.doneAt': new Date() }),
        },
      },
      { new: true },
    );
  } catch (err) {
    logger.error(
      { err, order: claimed.number, attempt: claimed.payment.refund.attempts },
      'Refund failed; the payment sweep will try again',
    );
    await Order.updateOne(
      { _id: claimed._id },
      { $set: { 'payment.refund.status': 'failed', 'payment.refund.startedAt': null } },
    );
    // No more tries left: a person must send it from Razorpay's dashboard.
    if (claimed.payment.refund.attempts >= MAX_REFUND_ATTEMPTS)
      notifyTeam('refund_failed', claimed);
    return claimed;
  }
}

/** Starts a refund without making the caller wait (after a cancel). */
export function refundInBackground(order) {
  if (order?.payment?.status !== 'refund_due') return;
  refundOrder(order).catch((err) =>
    logger.error({ err, order: order.number }, 'Refund could not start'),
  );
}

/* ---------------- The sweep ---------------- */

const BATCH = 50;

/**
 * Every few minutes: unpaid orders past their hold are checked with
 * Razorpay (paid → settled, otherwise → stock back), and owed refunds that
 * failed are tried again. Returns what happened.
 */
export async function sweepPayments({ now = Date.now() } = {}) {
  const result = { settled: 0, expired: 0, refunds: 0, failed: 0 };

  const due = await Order.find({
    status: 'pending_payment',
    holdUntil: T({ $lte: new Date(now) }),
  })
    .sort({ holdUntil: 1 })
    .limit(BATCH);
  for (const order of due) {
    try {
      let attempts = [];
      if (order.payment.gatewayOrderId && razorpay.isReady()) {
        attempts = await razorpay.fetchOrderPayments(order.payment.gatewayOrderId);
      }
      const paid = attempts.find(
        (p) => ['captured', 'authorized'].includes(p.status) && matches(order, p),
      );
      if (paid) {
        await settle(order, paid);
        result.settled += 1;
      } else if (await expireOrder(order._id, 'not paid in time')) {
        result.expired += 1;
      }
    } catch (err) {
      // Razorpay unreachable: tried again on the next sweep (a late payment
      // is still caught then, or by the webhook).
      result.failed += 1;
      logger.warn({ err, order: order.number }, 'Could not check an unpaid order');
    }
  }

  const owed = await Order.find({
    'payment.method': 'online',
    'payment.status': 'refund_due',
    'payment.refund.id': null,
    'payment.refund.attempts': T({ $lt: MAX_REFUND_ATTEMPTS }),
    'payment.gatewayPaymentId': T({ $ne: null }),
  }).limit(BATCH);
  for (const order of owed) {
    const after = await refundOrder(order);
    if (after?.payment?.refund?.id) result.refunds += 1;
  }
  result.refunds += await returns.retryReturnRefunds({ limit: BATCH });
  return result;
}

/** Runs the sweep while the server runs (not in tests). */
export function startPaymentSweep({ minutes, isTest }) {
  if (isTest) return () => {};
  const run = () =>
    sweepPayments()
      .then(
        (r) => (r.settled || r.expired || r.refunds || r.failed) && logger.info(r, 'Payment sweep'),
      )
      .catch((err) => logger.warn({ err }, 'Payment sweep failed'));
  const first = setTimeout(run, 30_000);
  const every = setInterval(run, minutes * 60_000);
  first.unref();
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
