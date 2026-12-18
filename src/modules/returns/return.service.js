import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { logger } from '../../config/logger.js';
import { MAX_REFUND_ATTEMPTS } from '../../config/orders.js';
import { PERMISSIONS } from '../../config/permissions.js';
import {
  OPEN_RETURN_STATUSES,
  PHOTO_REASONS,
  REJECTABLE,
  RETURN_STATUSES,
  SHOPPER_WITHDRAWABLE,
} from '../../config/returns.js';
import { folderFor, isOurMedia } from '../../services/media/index.js';
import { AppError } from '../../utils/AppError.js';
import { paginate } from '../../utils/pagination.js';
import { withTransaction } from '../../utils/transaction.js';
import { recordActivity } from '../activity/activity.service.js';
import { Product } from '../catalog/product.model.js';
import { notifyTeam } from '../notifications/notification.service.js';
import { Order } from '../orders/order.model.js';
import * as razorpay from '../payments/razorpay.js';
import { getSettings } from '../settings/settings.service.js';
import * as emails from './returnEmails.js';
import { Return } from './return.model.js';

/**
 * Returns, from the shopper's request to the money going back.
 *
 *   shopper  requestReturn → (withdrawReturn while "requested")
 *   team     approve → markPickedUp → complete (restock + refund) | reject
 *   money    online: a Razorpay refund of refundAmount, retried by the
 *            payment sweep, finished by the webhook. COD: the team sends it
 *            to the shopper's UPI and saves the transaction number.
 *
 * Every status change is one atomic update guarded by the status the
 * screen saw, so two people (or two clicks) can never both move it.
 */
const T = (q) => mongoose.trusted(q);
const DAY = 86_400_000;

const notFound = () => AppError.notFound('RETURN_NOT_FOUND', 'Return not found');
const orderNotFound = () => AppError.notFound('ORDER_NOT_FOUND', 'Order not found');

/** "R" + the date in India (yymmdd) + 4 random digits: R2612174831. */
function newReturnNumber(now = Date.now()) {
  const day = new Date(now + 5.5 * 3600 * 1000).toISOString().slice(2, 10).replaceAll('-', '');
  return `R${day}${crypto.randomInt(1000, 10000)}`;
}

const returnDays = async () => (await getSettings()).returns.returnDays;

/** The last moment a return may be asked for, or null if the order is not delivered. */
export function windowEnd(order, days) {
  if (order.status !== 'delivered' || !order.deliveredAt) return null;
  return new Date(new Date(order.deliveredAt).getTime() + days * DAY);
}

/** Pieces of each line already in a return (withdrawn ones don't count). */
function usedByLine(returns) {
  const used = new Map();
  for (const r of returns) {
    if (r.status === 'cancelled') continue;
    const key = String(r.item.line);
    used.set(key, (used.get(key) ?? 0) + r.item.quantity);
  }
  return used;
}

/**
 * What goes back for these pieces: what was paid for them, less their
 * share of the coupon. Delivery is not refunded.
 */
export function refundFor(order, price, quantity) {
  const gross = price * quantity;
  const { couponDiscount, subtotal } = order.totals;
  if (!couponDiscount || !subtotal) return gross;
  return Math.max(0, gross - Math.round((couponDiscount * gross) / subtotal));
}

/* ---------------- What the shopper sees ---------------- */

export function shopperReturn(r) {
  return {
    number: r.number,
    lineId: String(r.item.line),
    name: r.item.name,
    image: r.item.image,
    size: r.item.size,
    color: r.item.color,
    quantity: r.item.quantity,
    reason: r.item.reason,
    status: r.status,
    createdAt: r.createdAt,
    history: r.history.map((h) => ({ status: h.status, at: h.at })),
    refundAmount: r.refundAmount,
    refundTo: r.refundTo,
    upi: r.upi,
    refund: r.refund?.status
      ? { status: r.refund.status, reference: r.refund.reference, doneAt: r.refund.doneAt }
      : null,
    rejection:
      r.status === 'rejected' ? { reason: r.rejection.reason, message: r.rejection.message } : null,
    canWithdraw: SHOPPER_WITHDRAWABLE.includes(r.status),
  };
}

/**
 * The returns part of an order for its shopper: the returns so far, until
 * when more may be asked for, and how many pieces of each line still can.
 */
export function returnsView(order, returns, days, now = Date.now()) {
  const end = windowEnd(order, days);
  const open = Boolean(end) && now < end.getTime();
  const used = usedByLine(returns);
  return {
    returns: returns.map(shopperReturn),
    returnWindow: end
      ? {
          endsAt: end,
          open,
          daysLeft: open ? Math.max(1, Math.ceil((end.getTime() - now) / DAY)) : 0,
        }
      : null,
    returnable: Object.fromEntries(
      order.items.map((line) => [
        String(line._id),
        open ? Math.max(0, line.quantity - (used.get(String(line._id)) ?? 0)) : 0,
      ]),
    ),
  };
}

/** Returns for these orders, grouped by order id (one query for a whole page). */
export async function returnsByOrder(orderIds) {
  if (!orderIds.length) return new Map();
  const rows = await Return.find({ 'order.id': T({ $in: orderIds }) })
    .sort({ createdAt: 1 })
    .lean();
  const map = new Map();
  for (const r of rows) {
    const key = String(r.order.id);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(r);
  }
  return map;
}

export { returnDays };

/* ---------------- The shopper ---------------- */

/** Only photos uploaded to our returns folder may be attached. */
function checkPhotos(photos) {
  const folder = `${folderFor('returns')}/`;
  for (const photo of photos) {
    if (!isOurMedia(photo) || !photo.publicId.startsWith(folder)) {
      throw AppError.unprocessable('PHOTO_NOT_UPLOADED', 'Please upload the photo again', {
        field: 'photos',
      });
    }
  }
}

/**
 * POST /account/orders/:number/returns { items: [{ lineId, quantity, reason }],
 * comment, photos, upi }: one return per line, made together in one
 * transaction. The order is touched in the same transaction, so two
 * requests at once for the same pieces can never both pass the check.
 */
export async function requestReturn(customer, number, body) {
  const days = await returnDays();
  const now = new Date();
  const by = { kind: 'customer', id: customer._id, name: customer.name };
  checkPhotos(body.photos);

  const lineIds = body.items.map((i) => i.lineId);
  if (new Set(lineIds).size !== lineIds.length) {
    throw AppError.unprocessable('RETURN_LINE_TWICE', 'Each item can be chosen once', {
      field: 'items',
    });
  }
  if (!body.photos.length && body.items.some((i) => PHOTO_REASONS.includes(i.reason))) {
    throw AppError.unprocessable('RETURN_PHOTO_REQUIRED', 'Please add a photo of the issue', {
      field: 'photos',
    });
  }

  const { order, created } = await withTransaction(async (session) => {
    const current = await Order.findOne({ number, customer: customer._id }).session(session);
    if (!current || ['pending_payment', 'expired'].includes(current.status)) throw orderNotFound();
    const end = windowEnd(current, days);
    if (!end) {
      throw AppError.conflict('RETURN_NOT_DELIVERED', 'Returns open once the order is delivered');
    }
    if (now >= end) {
      throw AppError.conflict(
        'RETURN_WINDOW_CLOSED',
        'The return window for this order has closed',
        {
          params: { days },
        },
      );
    }
    const cod = current.payment.method === 'cod';
    if (cod && !body.upi) {
      throw AppError.unprocessable('UPI_REQUIRED', 'Enter your UPI ID for the refund', {
        field: 'upi',
      });
    }

    // Touching the order makes two requests at once for it conflict:
    // MongoDB retries the later one, which then sees the first one's returns.
    await Order.updateOne(
      { _id: current._id },
      { $inc: { returnCount: body.items.length } },
      { session },
    );
    const existing = await Return.find({ 'order.id': current._id }).session(session).lean();
    const used = usedByLine(existing);

    const docs = body.items.map((choice, index) => {
      const line = current.items.id(choice.lineId);
      if (!line) {
        throw AppError.unprocessable('RETURN_LINE_UNKNOWN', 'This item is not in the order', {
          field: `items.${index}.lineId`,
        });
      }
      const left = line.quantity - (used.get(String(line._id)) ?? 0);
      if (choice.quantity > left) {
        throw AppError.conflict(
          left ? 'RETURN_QUANTITY_TOO_HIGH' : 'RETURN_ALREADY_REQUESTED',
          left
            ? `Only ${left} of this item can be returned`
            : 'A return for this item is already in',
          { field: `items.${index}.quantity`, params: { max: left } },
        );
      }
      return {
        number: newReturnNumber(now.getTime()),
        order: { id: current._id, number: current.number },
        customer: customer._id,
        item: {
          line: line._id,
          product: line.product,
          name: line.name,
          image: line.image,
          size: line.size,
          color: line.color,
          price: line.price,
          quantity: choice.quantity,
          reason: choice.reason,
        },
        comment: body.comment,
        photos: body.photos.map(({ url, publicId }) => ({ url, publicId })),
        refundAmount: refundFor(current, line.price, choice.quantity),
        refundTo: cod ? 'upi' : 'original',
        upi: cod ? body.upi : null,
        status: 'requested',
        history: [{ status: 'requested', at: now, by }],
      };
    });
    const made = await Return.create(docs, { session, ordered: true });
    return { order: current, created: made };
  }).catch((err) => {
    // Two returns drew the same number (1 in 9,000 on one day): ask again.
    if (err?.code === 11000 && err.keyPattern?.number) {
      throw AppError.conflict('RETURN_TRY_AGAIN', 'Please try again', {});
    }
    throw err;
  });

  for (const r of created) {
    notifyTeam('return_requested', order, {
      permission: PERMISSIONS.RETURNS,
      ret: r,
    });
  }
  Promise.resolve()
    .then(() => emails.sendReturnRequestedEmail(order, created))
    .catch((err) => logger.error({ err, order: order.number }, 'Return email failed'));
  return created;
}

/** POST /account/returns/:number/withdraw: the shopper changes their mind before the pickup. */
export async function withdrawReturn(customer, number) {
  const now = new Date();
  const by = { kind: 'customer', id: customer._id, name: customer.name };
  const updated = await Return.findOneAndUpdate(
    { number, customer: customer._id, status: T({ $in: SHOPPER_WITHDRAWABLE }) },
    { $set: { status: 'cancelled' }, $push: { history: { status: 'cancelled', at: now, by } } },
    { new: true },
  ).lean();
  if (updated) return updated;
  const current = await Return.findOne({ number, customer: customer._id }).lean();
  if (!current) throw notFound();
  throw AppError.conflict('RETURN_CANT_WITHDRAW', 'The pickup is already on its way', {
    params: { status: current.status },
  });
}

/* ---------------- The team ---------------- */

const adminActor = (req) => ({ kind: 'admin', id: req.admin.id, name: req.admin.name });

/** Tabs on the admin's Returns page, left to right. '' = all. */
export const RETURN_TABS = Object.freeze([...RETURN_STATUSES, '']);

function searchFilter(q) {
  const text = q?.trim();
  if (!text) return null;
  const upper = text.toUpperCase();
  if (/^R\d{2,10}$/.test(upper)) return { number: T({ $regex: `^${upper}` }) };
  if (/^VS\d{2,10}$/.test(upper)) return { 'order.number': T({ $regex: `^${upper}` }) };
  return null;
}

function listItem(r, order) {
  return {
    id: r.number,
    status: r.status,
    createdAt: r.createdAt,
    waitingSince: r.history.at(-1)?.at ?? r.createdAt,
    orderId: String(r.order.id),
    orderNumber: r.order.number,
    customer: order?.contact?.name ?? '',
    phone: order?.contact?.phone ?? '',
    item: itemView(r),
    action: 'return',
    refundAmount: r.refundAmount,
    paymentMethod: order?.payment?.method ?? null,
  };
}

const itemView = (r) => ({
  lineId: String(r.item.line),
  productId: String(r.item.product),
  name: r.item.name,
  image: r.item.image,
  size: r.item.size,
  color: r.item.color,
  price: r.item.price,
  quantity: r.item.quantity,
  reason: r.item.reason,
  note: r.comment,
  action: 'return',
});

/**
 * GET /admin/returns?status=&q=&page= → { items, counts, pagination }.
 * Open tabs show the oldest first (the queue); the rest newest first.
 * Search: a return number (R…) or an order number (VS…); anything else
 * matches the shopper's name.
 */
export async function listReturns({ status, q, page, pageSize }) {
  const filter = {};
  const search = searchFilter(q);
  if (search) Object.assign(filter, search);
  else if (q?.trim()) {
    const escaped = q
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .slice(0, 60);
    const orders = await Order.find(
      { 'contact.name': T({ $regex: escaped, $options: 'i' }) },
      { _id: 1 },
    )
      .limit(200)
      .lean();
    filter['order.id'] = T({ $in: orders.map((o) => o._id) });
  }

  const grouped = await Return.aggregate([
    { $match: filter },
    { $group: { _id: '$status', n: { $sum: 1 } } },
  ]);
  const byStatus = new Map(grouped.map((g) => [g._id, g.n]));
  const counts = Object.fromEntries(RETURN_STATUSES.map((s) => [s, byStatus.get(s) ?? 0]));
  counts.all = grouped.reduce((n, g) => n + g.n, 0);

  const queue = OPEN_RETURN_STATUSES.includes(status);
  const result = await paginate(Return, status ? { ...filter, status } : filter, {
    page,
    pageSize,
    sort: { createdAt: queue ? 1 : -1 },
  });
  const orders = await Order.find(
    { _id: T({ $in: result.items.map((r) => r.order.id) }) },
    { contact: 1, payment: 1 },
  ).lean();
  const byId = new Map(orders.map((o) => [String(o._id), o]));
  return {
    items: result.items.map((r) => listItem(r, byId.get(String(r.order.id)))),
    counts,
    pagination: result.pagination,
  };
}

const actorView = (by) => ({ kind: by.kind, name: by.kind === 'admin' ? by.name : '' });

async function detail(r) {
  const [order, settings] = await Promise.all([Order.findById(r.order.id).lean(), getSettings()]);
  const deliveredAt = order?.deliveredAt ?? null;
  const a = order?.address;
  return {
    id: r.number,
    status: r.status,
    createdAt: r.createdAt,
    history: r.history.map((h) => ({ status: h.status, at: h.at, by: actorView(h.by) })),
    items: [itemView(r)],
    photos: r.photos.map((p) => ({ url: p.url })),
    comment: r.comment,
    refundAmount: r.refundAmount,
    // The UPI ID itself for COD, so the screens can show where the money goes.
    refundTo: r.refundTo === 'upi' ? r.upi : 'original',
    refund: r.refund?.status
      ? {
          status: r.refund.status,
          reference: r.refund.reference ?? r.refund.id,
          at: r.refund.doneAt,
          attempts: r.refund.attempts,
          // Sent by the team another way after Razorpay kept refusing.
          outside: r.refundTo === 'original' && Boolean(r.refund.reference),
        }
      : null,
    restocked: r.restocked,
    rejectReason: r.rejection?.reason ?? null,
    rejectMessage: r.rejection?.message ?? '',
    returnDays: settings.returns.returnDays,
    storeName: settings.store.name,
    exchangeStock: null,
    order: order
      ? {
          id: String(order._id),
          number: order.number,
          placedAt: order.createdAt,
          deliveredAt,
          daysAfterDelivery: deliveredAt
            ? Math.floor((new Date(r.createdAt) - new Date(deliveredAt)) / DAY)
            : null,
          paymentMethod: order.payment.method,
          total: order.totals.total,
          coupon: order.coupon?.code ?? null,
          customerId: String(order.customer),
          customer: order.contact,
          address: {
            name: a.name,
            line: [a.line1, a.line2, a.landmark].filter(Boolean).join(', '),
            city: a.city,
            state: a.state,
            pincode: a.pincode,
          },
        }
      : null,
  };
}

/** GET /admin/returns/:number */
export async function getReturn(number) {
  const r = await Return.findOne({ number }).lean();
  if (!r) throw notFound();
  return detail(r);
}

/** The returns of one order, for the admin's order page. */
export async function returnsOfOrder(orderId) {
  const rows = await Return.find({ 'order.id': orderId }).sort({ createdAt: 1 }).lean();
  return rows.map((r) => ({
    id: r.number,
    status: r.status,
    lineId: String(r.item.line),
    quantity: r.item.quantity,
    refundAmount: r.refundAmount,
    createdAt: r.createdAt,
  }));
}

/** How many returns this customer has made (withdrawn ones don't count). */
export const countCustomerReturns = (customerId) =>
  Return.countDocuments({ customer: customerId, status: T({ $ne: 'cancelled' }) });

/** Return requests waiting for the team's review (the dashboard). */
export const countWaitingReturns = () => Return.countDocuments({ status: 'requested' });

/**
 * Moves a return on, only from the status the screen saw. Runs `more` in
 * the same transaction (restocking). Throws RETURN_ALREADY_UPDATED if
 * someone else moved it first.
 */
async function move(req, number, { from, to, set = {}, action, data, more }) {
  const now = new Date();
  const by = adminActor(req);
  return withTransaction(async (session) => {
    const updated = await Return.findOneAndUpdate(
      { number, status: T({ $in: from }) },
      { $set: { status: to, ...set }, $push: { history: { status: to, at: now, by } } },
      { new: true, session },
    );
    if (!updated) {
      const exists = await Return.exists({ number }).session(session);
      if (!exists) throw notFound();
      throw AppError.conflict('RETURN_ALREADY_UPDATED', 'This return was just updated', {});
    }
    if (more) await more(updated, session);
    await recordActivity(
      req,
      {
        action,
        target: { kind: 'return', id: updated._id },
        data: {
          number: updated.number,
          order: updated.order.number,
          from: from.join('|'),
          to,
          ...data,
        },
      },
      { session },
    );
    return updated;
  });
}

const later = (label, ret, fn) =>
  Promise.resolve()
    .then(fn)
    .catch((err) => logger.error({ err, ret: ret.number }, `${label} failed`));

const orderOf = (r) => Order.findById(r.order.id).lean();

/** POST /admin/returns/:number/approve: the courier will collect it. */
export async function approve(req, number) {
  const r = await move(req, number, {
    from: ['requested'],
    to: 'pickup_scheduled',
    action: 'return.approved',
  });
  later('Return approved email', r, async () =>
    emails.sendReturnApprovedEmail(await orderOf(r), r),
  );
  return detail(r.toObject());
}

/** POST /admin/returns/:number/picked-up: the piece is at the studio. */
export async function markPickedUp(req, number) {
  const r = await move(req, number, {
    from: ['pickup_scheduled'],
    to: 'picked_up',
    action: 'return.picked_up',
  });
  return detail(r.toObject());
}

/**
 * POST /admin/returns/:number/complete { restock, reference? }: the piece
 * passed the check. It goes back on sale (restock) and the money goes back:
 * through Razorpay for online payments, or by the team to the shopper's UPI
 * for COD (reference = the UPI transaction number, required).
 */
export async function complete(req, number, { restock, reference }) {
  const current = await Return.findOne({ number }).lean();
  if (!current) throw notFound();
  const upi = current.refundTo === 'upi';
  // Nothing to send (a coupon covered these pieces): the refund is done at once.
  const nothing = current.refundAmount === 0;
  if (upi && !reference && !nothing) {
    throw AppError.unprocessable('UTR_REQUIRED', 'Enter the UPI transaction number', {
      field: 'reference',
    });
  }
  const now = new Date();
  const r = await move(req, number, {
    from: ['picked_up'],
    to: 'completed',
    set: {
      restocked: restock,
      ...(upi || nothing
        ? {
            'refund.status': 'processed',
            'refund.reference': reference || null,
            'refund.doneAt': now,
          }
        : { 'refund.status': 'pending' }),
    },
    action: 'return.completed',
    data: { restock, amount: current.refundAmount, ...(upi && { reference }) },
    more: async (ret, session) => {
      if (!restock) return;
      await Product.updateOne(
        { _id: ret.item.product, 'sizes.size': ret.item.size },
        { $inc: { 'sizes.$.stock': ret.item.quantity } },
        { session },
      );
    },
  });
  const done = upi || nothing ? r : await refundReturn(r);
  later('Refund email', done, async () => emails.sendReturnRefundEmail(await orderOf(done), done));
  return detail(done.toObject ? done.toObject() : done);
}

/** POST /admin/returns/:number/reject { reason, message } */
export async function reject(req, number, { reason, message }) {
  const r = await move(req, number, {
    from: REJECTABLE,
    to: 'rejected',
    set: { 'rejection.reason': reason, 'rejection.message': message },
    action: 'return.rejected',
    data: { reason },
  });
  later('Return rejected email', r, async () =>
    emails.sendReturnRejectedEmail(await orderOf(r), r),
  );
  return detail(r.toObject());
}

/**
 * POST /admin/returns/:number/refunded-outside { reference }: Razorpay kept
 * refusing this return's refund, so the team sent it another way (UPI /
 * bank) and records the transaction number. Only for a refund that failed
 * and is not being tried right now; the sweep never tries it again.
 */
export async function refundedOutside(req, number, { reference }) {
  const STALE = new Date(Date.now() - 10 * 60_000);
  const r = await withTransaction(async (session) => {
    const updated = await Return.findOneAndUpdate(
      {
        number,
        status: 'completed',
        refundTo: 'original',
        'refund.id': null,
        'refund.status': 'failed',
        $or: [{ 'refund.startedAt': null }, { 'refund.startedAt': T({ $lt: STALE }) }],
      },
      {
        $set: {
          'refund.status': 'processed',
          'refund.reference': reference,
          'refund.doneAt': new Date(),
        },
      },
      { new: true, session },
    );
    if (!updated) {
      if (!(await Return.exists({ number }).session(session))) throw notFound();
      throw AppError.conflict(
        'REFUND_NOT_FAILED',
        'Only a refund Razorpay refused can be marked as sent another way',
      );
    }
    await recordActivity(
      req,
      {
        action: 'return.refunded_outside',
        target: { kind: 'return', id: updated._id },
        data: { number: updated.number, reference, amount: updated.refundAmount },
      },
      { session },
    );
    return updated;
  });
  return detail(r.toObject());
}

/* ---------------- Refunds through Razorpay ---------------- */

/**
 * Sends a completed online return's money back, once. Claims the return
 * first, so two calls never refund twice; a failure is left for the sweep,
 * and after MAX_REFUND_ATTEMPTS the team is told. Never throws.
 */
export async function refundReturn(ret) {
  if (ret.refundTo !== 'original' || ret.status !== 'completed') return ret;
  const STALE = new Date(Date.now() - 10 * 60_000);
  const claimed = await Return.findOneAndUpdate(
    {
      _id: ret._id,
      status: 'completed',
      refundTo: 'original',
      'refund.id': null,
      'refund.status': T({ $in: ['pending', 'failed'] }),
      'refund.attempts': T({ $lt: MAX_REFUND_ATTEMPTS }),
      $or: [{ 'refund.startedAt': null }, { 'refund.startedAt': T({ $lt: STALE }) }],
    },
    { $set: { 'refund.startedAt': new Date() }, $inc: { 'refund.attempts': 1 } },
    { new: true },
  );
  if (!claimed) return ret;
  const order = await Order.findById(claimed.order.id, { payment: 1, number: 1 }).lean();
  try {
    if (!order?.payment?.gatewayPaymentId) throw new Error('The order has no Razorpay payment');
    const refund = await razorpay.refundPayment(order.payment.gatewayPaymentId, {
      amount: claimed.refundAmount,
      receipt: claimed.number,
      notes: { order: claimed.order.number, return: claimed.number },
    });
    const done = refund.status === 'processed';
    return await Return.findByIdAndUpdate(
      claimed._id,
      {
        $set: {
          'refund.id': refund.id,
          'refund.status': done ? 'processed' : 'pending',
          'refund.startedAt': null,
          ...(done && { 'refund.doneAt': new Date() }),
        },
      },
      { new: true },
    );
  } catch (err) {
    logger.error(
      { err, ret: claimed.number, attempt: claimed.refund.attempts },
      'Return refund failed; the payment sweep will try again',
    );
    const failed = await Return.findByIdAndUpdate(
      claimed._id,
      { $set: { 'refund.status': 'failed', 'refund.startedAt': null } },
      { new: true },
    );
    if (claimed.refund.attempts >= MAX_REFUND_ATTEMPTS) tellRefundFailed(failed);
    return failed;
  }
}

async function tellRefundFailed(ret) {
  const order = await orderOf(ret);
  if (order) notifyTeam('return_refund_failed', order, { permission: PERMISSIONS.RETURNS, ret });
}

/**
 * Razorpay's word on a refund (webhook). Returns 'unknown refund' when the
 * refund is not one of a return's, so the order code can look for it.
 */
export async function onRefundEvent(refundId, done) {
  const updated = await Return.findOneAndUpdate(
    { 'refund.id': refundId },
    {
      $set: done
        ? { 'refund.status': 'processed', 'refund.doneAt': new Date() }
        : // Cleared so the sweep tries again (it counts the attempts).
          { 'refund.status': 'failed', 'refund.id': null },
    },
    { new: true },
  );
  if (!updated) return 'unknown refund';
  if (!done) {
    logger.error({ ret: updated.number }, 'A return refund failed at Razorpay');
    if (updated.refund.attempts >= MAX_REFUND_ATTEMPTS) tellRefundFailed(updated);
  }
  return done ? 'refunded' : 'refund failed';
}

/** The payment sweep: completed online returns whose refund is owed or failed. */
export async function retryReturnRefunds({ limit = 50 } = {}) {
  const owed = await Return.find({
    status: 'completed',
    refundTo: 'original',
    'refund.id': null,
    'refund.status': T({ $in: ['pending', 'failed'] }),
    'refund.attempts': T({ $lt: MAX_REFUND_ATTEMPTS }),
  }).limit(limit);
  let sent = 0;
  for (const ret of owed) {
    const after = await refundReturn(ret);
    if (after?.refund?.id) sent += 1;
  }
  return sent;
}
