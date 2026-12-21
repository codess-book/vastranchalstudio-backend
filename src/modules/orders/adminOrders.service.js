import mongoose from 'mongoose';
import { logger } from '../../config/logger.js';
import {
  COUNTED_STATUSES,
  MAX_NOTES,
  nextStatus,
  ORDER_FLOW,
  PARCEL_BACK_REASONS,
  PARCEL_BACK_STATUSES,
  STORE_CANCELLABLE,
} from '../../config/orders.js';
import { can, PERMISSIONS } from '../../config/permissions.js';
import { AppError } from '../../utils/AppError.js';
import { paginate } from '../../utils/pagination.js';
import { withTransaction } from '../../utils/transaction.js';
import { recordActivity } from '../activity/activity.service.js';
import { Customer } from '../account/customer.model.js';
import { AdminUser } from '../admin/adminUser.model.js';
import { getSettings } from '../settings/settings.service.js';
import { refundInBackground } from '../payments/payment.service.js';
import { returnStock } from './orderEffects.js';
import { OPEN_RETURN_STATUSES } from '../../config/returns.js';
import { issueInvoice, invoiceView } from './invoice.service.js';
import { Order } from './order.model.js';
import { countCustomerReturns, returnsByOrder, returnsOfOrder } from '../returns/return.service.js';
import {
  sendOrderCancelledEmail,
  sendOrderDeliveredEmail,
  sendOrderOutForDeliveryEmail,
  sendOrderShippedEmail,
} from './orderEmails.js';

/**
 * The team's side of orders (/admin/orders): the work queues, one order,
 * moving it along, cancelling it and team notes.
 *
 * Every change is one atomic update that names the status it moves from,
 * so two people clicking at once (or a shopper cancelling while the team
 * ships) can never both win: the second gets ORDER_ALREADY_UPDATED and a
 * fresh screen. Changes and their audit entry are saved together; emails to
 * the shopper go out after, and a failed email never undoes the change.
 */

const DAY = 86_400_000;
const T = (q) => mongoose.trusted(q);

/** Orders the team works with: payment-in-progress and expired ones are not orders yet. */
const VISIBLE = ['placed', ...ORDER_FLOW.slice(1), 'cancelled'];

/** List tabs, left to right: the day's work, then the rest. '' = all. */
export const ORDER_TABS = Object.freeze({
  placed: ['placed'],
  confirmed: ['confirmed'],
  packed: ['packed'],
  transit: ['shipped', 'out_for_delivery'],
  delivered: ['delivered'],
  cancelled: ['cancelled'],
  '': VISIBLE,
});

/** Queues waiting on the team show the oldest first (it has waited longest). */
const OLDEST_FIRST = new Set(['placed', 'confirmed', 'packed']);

const notFound = () => AppError.notFound('ORDER_NOT_FOUND', 'Order not found');
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The person doing it, as saved on the order (name kept as it was then). */
const adminActor = (req) => ({ kind: 'admin', id: req.admin.id, name: req.admin.name });

/**
 * Search box: an order number (or its end), a phone number (4+ digits), a
 * coupon code or a name. Everything typed is escaped: it is text, never a
 * query.
 */
function searchFilter(q) {
  const text = q.trim();
  if (!text) return null;
  const upper = text.toUpperCase().replace(/^#/, '');
  if (/^VS\d{2,10}$/.test(upper)) return { number: T({ $regex: `^${upper}` }) };
  const digits = text.replace(/\D/g, '');
  if (digits.length >= 4 && digits.length === text.replace(/[\s+-]/g, '').length) {
    const last10 = digits.slice(-10);
    return {
      $or: [
        { number: T({ $regex: `${last10}$` }) },
        { 'contact.phone': T({ $regex: last10 }) },
        { 'address.phone': T({ $regex: last10 }) },
      ],
    };
  }
  const name = () => T({ $regex: escapeRegex(text), $options: 'i' });
  return {
    $or: [{ 'coupon.code': upper }, { 'contact.name': name() }, { 'address.name': name() }],
  };
}

function baseFilter({ q, payment, days }) {
  const parts = [];
  const search = searchFilter(q ?? '');
  if (search) parts.push(search);
  if (payment) parts.push({ 'payment.method': payment });
  if (days) parts.push({ createdAt: T({ $gte: new Date(Date.now() - days * DAY) }) });
  return parts;
}

/** Last time the order changed status: how long it has waited. */
const waitingSince = (o) => o.history.at(-1)?.at ?? o.createdAt;

const listItem = (o) => ({
  id: String(o._id),
  number: o.number,
  placedAt: o.createdAt,
  waitingSince: waitingSince(o),
  customer: o.address.name,
  phone: o.address.phone,
  city: o.address.city,
  items: o.items.map((i) => ({
    id: String(i._id),
    productId: String(i.product),
    slug: i.slug,
    name: i.name,
    size: i.size,
    color: i.color,
    quantity: i.quantity,
    price: i.price,
    image: i.image,
  })),
  units: o.items.reduce((n, i) => n + i.quantity, 0),
  total: o.totals.total,
  paymentMethod: o.payment.method,
  paymentStatus: o.payment.status,
  status: o.status,
  returnStatus: null,
});

/**
 * GET /admin/orders?status=&q=&payment=&days=&page=&pageSize=
 * -> { items, pagination, counts: { placed, confirmed, ..., all }, now }
 */
export async function listOrders({ status, q, payment, days, page, pageSize }) {
  const base = baseFilter({ q, payment, days });
  const statuses = ORDER_TABS[status] ?? VISIBLE;

  const [result, grouped] = await Promise.all([
    paginate(
      Order,
      { $and: [...base, { status: T({ $in: statuses }) }] },
      {
        page,
        pageSize,
        sort: OLDEST_FIRST.has(status) ? { createdAt: 1, _id: 1 } : { createdAt: -1, _id: -1 },
        select: 'number createdAt history address items totals payment status',
      },
    ),
    Order.aggregate([
      { $match: { $and: [...base, { status: { $in: VISIBLE } }] } },
      { $group: { _id: '$status', n: { $sum: 1 } } },
    ]),
  ]);

  const byStatus = new Map(grouped.map((g) => [g._id, g.n]));
  const counts = {};
  for (const [tab, list] of Object.entries(ORDER_TABS)) {
    counts[tab || 'all'] = list.reduce((n, s) => n + (byStatus.get(s) ?? 0), 0);
  }
  return {
    items: await withReturnStatus(result.items.map(listItem)),
    pagination: result.pagination,
    counts,
    now: new Date(),
  };
}

const OPEN_RETURNS = OPEN_RETURN_STATUSES;

/** The list badge: the return still being handled, else the latest one. */
async function withReturnStatus(items) {
  const delivered = items.filter((i) => i.status === 'delivered');
  const byOrder = await returnsByOrder(delivered.map((i) => new mongoose.Types.ObjectId(i.id)));
  return items.map((i) => {
    const list = (byOrder.get(i.id) ?? []).filter((r) => r.status !== 'cancelled');
    const current = list.find((r) => OPEN_RETURNS.includes(r.status)) ?? list.at(-1);
    return current ? { ...i, returnStatus: current.status } : i;
  });
}

/** Team names and roles for the people in an order's history and notes. */
async function teamNames(order) {
  const ids = new Set();
  for (const entry of [...order.history, ...(order.notes ?? [])]) {
    if (entry.by?.kind === 'admin' && entry.by.id) ids.add(String(entry.by.id));
  }
  if (order.cancellation?.by?.kind === 'admin') ids.add(String(order.cancellation.by.id));
  if (!ids.size) return new Map();
  const people = await AdminUser.find({ _id: T({ $in: [...ids] }) }, 'name role').lean();
  return new Map(people.map((p) => [String(p._id), p]));
}

/** { kind, name, role }: the admin writes it as "Neha (Owner)", "Customer" or "System". */
function actorView(by, team) {
  if (!by) return { kind: 'system', name: '', role: null };
  if (by.kind !== 'admin') return { kind: by.kind, name: '', role: null };
  const now = team.get(String(by.id));
  return { kind: 'admin', name: now?.name ?? by.name, role: now?.role ?? null };
}

async function customerStats(req, order) {
  const mine = { customer: order.customer, status: T({ $in: COUNTED_STATUSES }) };
  const [count, returnCount, person, spent] = await Promise.all([
    Order.countDocuments(mine),
    countCustomerReturns(order.customer),
    Customer.findById(order.customer, 'codOff').lean(),
    can(req.admin, PERMISSIONS.REPORTS)
      ? Order.aggregate([
          { $match: { customer: order.customer, status: { $in: COUNTED_STATUSES } } },
          { $group: { _id: null, total: { $sum: '$totals.total' } } },
        ]).then((rows) => rows[0]?.total ?? 0)
      : null,
  ]);
  return {
    orders: count,
    returns: returnCount,
    ...(spent !== null && { spent }),
    // The team turned Cash on Delivery off for this person (Customers page).
    codOff: person?.codOff ? { reason: person.codOff.reason, at: person.codOff.at } : null,
  };
}

/** One order for the team: everything, including notes and who did what. */
async function adminOrder(req, order) {
  const o = order.toObject ? order.toObject() : order;
  const [team, stats, returns] = await Promise.all([
    teamNames(o),
    customerStats(req, o),
    returnsOfOrder(o._id),
  ]);
  return {
    id: String(o._id),
    number: o.number,
    placedAt: o.createdAt,
    status: o.status,
    customerId: String(o.customer),
    customer: { name: o.contact.name, phone: o.contact.phone, email: o.contact.email },
    address: o.address,
    items: listItem(o).items.map((line, index) => ({
      ...line,
      category: o.items[index].category,
      mrp: o.items[index].mrp,
      gstRate: o.items[index].gstRate,
    })),
    mrp: o.totals.mrp,
    subtotal: o.totals.subtotal,
    discount: o.totals.couponDiscount,
    coupon: o.coupon?.code ?? null,
    shipping: o.totals.shipping,
    codFee: o.totals.codFee ?? 0,
    total: o.totals.total,
    paymentMethod: o.payment.method,
    paymentChannel: o.payment.channel,
    paymentStatus: o.payment.status,
    paymentRef: o.payment.gatewayPaymentId,
    refundRef: o.payment.refund?.reference ?? o.payment.refund?.id ?? null,
    // An online refund still owed: whether Razorpay refused it (failed) and how often.
    refund:
      o.payment.method === 'online' && o.payment.refund?.status
        ? {
            status: o.payment.refund.status,
            attempts: o.payment.refund.attempts,
            outside: Boolean(o.payment.refund.reference),
          }
        : null,
    paidAt: o.payment.paidAt,
    courier: o.courier?.trackingId ? o.courier : null,
    deliveredAt: o.deliveredAt,
    invoice: invoiceView(o),
    cancel: o.cancellation?.at
      ? {
          by: o.cancellation.by?.kind === 'customer' ? 'customer' : 'store',
          reason: o.cancellation.reason,
          note: o.cancellation.note,
          restocked: o.stockReturned,
          at: o.cancellation.at,
          who: actorView(o.cancellation.by, team),
        }
      : null,
    history: o.history.map((h) => ({ status: h.status, at: h.at, by: actorView(h.by, team) })),
    notes: (o.notes ?? []).map((n) => ({
      id: String(n._id),
      text: n.text,
      at: n.at,
      by: actorView(n.by, team),
    })),
    customerStats: stats,
    // Every return of this order, oldest first (one per line, like the shop).
    returns,
    returnRequest: returns.find((r) => OPEN_RETURNS.includes(r.status)) ?? returns.at(-1) ?? null,
  };
}

const findVisible = async (id, session) => {
  const order = await Order.findById(id).session(session ?? null);
  if (!order || !VISIBLE.includes(order.status)) throw notFound();
  return order;
};

/** GET /admin/orders/:id */
export async function getOrder(req, id) {
  return adminOrder(req, await findVisible(id));
}

/** Sends the shopper the email for a step they care about; never throws. */
function tellShopper(order, status) {
  const send = {
    shipped: () => sendOrderShippedEmail(order),
    out_for_delivery: () => sendOrderOutForDeliveryEmail(order),
    delivered: async () =>
      sendOrderDeliveredEmail(order, { returnDays: (await getSettings()).returns.returnDays }),
    cancelled: () => sendOrderCancelledEmail(order),
  }[status];
  if (!send) return;
  Promise.resolve()
    .then(send)
    .catch((err) => logger.error({ err, order: order.number, status }, 'Order email failed'));
}

/** The update that moves one order from `from` to `to` (no checks: see moveOne). */
function moveUpdate(req, to, { courier, trackingId }, order) {
  const now = new Date();
  const set = { status: to };
  if (to === 'shipped') set.courier = { name: courier, trackingId };
  if (to === 'delivered') {
    set.deliveredAt = now;
    if (order.payment.method === 'cod' && order.payment.status === 'pending') {
      set['payment.status'] = 'paid';
      set['payment.paidAt'] = now;
    }
  }
  return {
    $set: set,
    $push: { history: { status: to, at: now, by: adminActor(req), note: '' } },
  };
}

/**
 * Moves one order one step. The filter names the status it must still be
 * in, so a change someone else just made is never overwritten.
 */
async function moveOne(req, id, to, extra = {}) {
  const from = ORDER_FLOW[ORDER_FLOW.indexOf(to) - 1];
  const result = await withTransaction(async (session) => {
    const current = await findVisible(id, session);
    if (current.status !== from) return { current, moved: null };
    let moved = await Order.findOneAndUpdate(
      { _id: current._id, status: from },
      moveUpdate(req, to, extra, current),
      { new: true, session },
    );
    if (!moved) return { current, moved: null };
    // Handed to the courier: the tax invoice gets its number now.
    if (to === 'shipped') moved = await issueInvoice(moved, session);
    await recordActivity(
      req,
      {
        action: 'order.status_changed',
        target: { kind: 'order', id: moved._id },
        data: { from, to, ...(to === 'shipped' && { courier: extra.courier }) },
      },
      { session },
    );
    return { current, moved };
  });
  return result;
}

/**
 * POST /admin/orders/:id/status { to, courier?, trackingId? }
 * Only the next step is allowed (placed → confirmed → packed → shipped →
 * out_for_delivery → delivered). Shipping needs the courier and tracking.
 */
export async function advanceOrder(req, id, { to, courier, trackingId }) {
  if (to === 'shipped' && (!courier || !trackingId)) {
    throw AppError.unprocessable('TRACKING_REQUIRED', 'Courier and tracking number are needed', {
      field: courier ? 'trackingId' : 'courier',
    });
  }
  const { current, moved } = await moveOne(req, id, to, { courier, trackingId });
  if (!moved) {
    throw AppError.conflict('ORDER_ALREADY_UPDATED', 'This order was just updated', {
      params: { status: current.status, next: nextStatus(current.status) },
    });
  }
  tellShopper(moved, to);
  return adminOrder(req, moved);
}

/**
 * POST /admin/orders/status { ids, to }: several orders one step at once
 * (from the list). Orders that already moved are skipped, not failed.
 * Shipping is one by one: each parcel has its own tracking number.
 */
export async function advanceOrders(req, { ids, to }) {
  if (to === 'shipped') {
    throw AppError.unprocessable('BULK_SHIP_NOT_ALLOWED', 'Ship orders one at a time', {
      field: 'to',
    });
  }
  let done = 0;
  for (const id of new Set(ids)) {
    try {
      const { moved } = await moveOne(req, id, to);
      if (moved) {
        done += 1;
        tellShopper(moved, to);
      }
    } catch (err) {
      if (!(err instanceof AppError && err.statusCode === 404)) throw err;
    }
  }
  return { done, skipped: ids.length - done };
}

/**
 * POST /admin/orders/:id/cancel { reason, note, restock }
 * Until the courier has it. Pieces go back to stock unless the team says
 * not to (a damaged piece). Paid online → the refund is owed (refund_due);
 * COD → nothing was charged.
 *
 * After it shipped, only a parcel that never reached the shopper ends this way
 * (refused at the door, address not found, lost): same steps, its own reasons.
 */
export async function cancelOrder(req, id, { reason, note, restock }) {
  const by = adminActor(req);
  const order = await withTransaction(async (session) => {
    const current = await findVisible(id, session);
    const parcelBack = PARCEL_BACK_REASONS.includes(reason);
    const from = parcelBack ? PARCEL_BACK_STATUSES : STORE_CANCELLABLE;
    if (!from.includes(current.status)) {
      throw AppError.conflict(
        current.status === 'cancelled' ? 'ORDER_ALREADY_CANCELLED' : 'ORDER_CANT_CANCEL',
        'This order can no longer be cancelled',
        { params: { status: current.status } },
      );
    }
    const now = new Date();
    const updated = await Order.findOneAndUpdate(
      { _id: current._id, status: current.status, stockReturned: false },
      {
        $set: {
          status: 'cancelled',
          'payment.status': current.payment.status === 'paid' ? 'refund_due' : 'not_charged',
          cancellation: { reason, note, by, at: now },
          stockReturned: restock,
        },
        $push: { history: { status: 'cancelled', at: now, by, note: '' } },
      },
      { new: true, session },
    );
    if (!updated) throw AppError.conflict('ORDER_ALREADY_UPDATED', 'This order was just updated');
    if (restock) await returnStock(updated, session);
    await recordActivity(
      req,
      {
        action: 'order.cancelled',
        target: { kind: 'order', id: updated._id },
        data: { from: current.status, reason, restock },
      },
      { session },
    );
    return updated;
  });
  tellShopper(order, 'cancelled');
  // Paid online: the money goes back by itself (retried by the payment sweep).
  refundInBackground(order);
  return adminOrder(req, order);
}

/**
 * POST /admin/orders/:id/refunded-outside { reference }: Razorpay kept
 * refusing the refund of a cancelled online order, so the team sent the
 * money another way (UPI / bank) and records its transaction number. Only
 * for a refund that failed and is not being tried right now; afterwards the
 * payment sweep leaves it alone, so the money can never go twice.
 */
export async function refundedOutside(req, id, { reference }) {
  const STALE = new Date(Date.now() - 10 * 60_000);
  const order = await withTransaction(async (session) => {
    const updated = await Order.findOneAndUpdate(
      {
        _id: id,
        'payment.method': 'online',
        'payment.status': 'refund_due',
        'payment.refund.id': null,
        'payment.refund.status': 'failed',
        $or: [
          { 'payment.refund.startedAt': null },
          { 'payment.refund.startedAt': T({ $lt: STALE }) },
        ],
      },
      {
        $set: {
          'payment.status': 'refunded',
          'payment.refund.status': 'processed',
          'payment.refund.reference': reference,
          'payment.refund.doneAt': new Date(),
        },
      },
      { new: true, session },
    );
    if (!updated) {
      await findVisible(id, session);
      throw AppError.conflict(
        'REFUND_NOT_FAILED',
        'Only a refund Razorpay refused can be marked as sent another way',
      );
    }
    await recordActivity(
      req,
      {
        action: 'order.refunded_outside',
        target: { kind: 'order', id: updated._id },
        data: { reference, amount: updated.totals.total },
      },
      { session },
    );
    return updated;
  });
  return adminOrder(req, order);
}

/** POST /admin/orders/:id/notes { text }: a note for the team, never shown to the shopper. */
export async function addOrderNote(req, id, { text }) {
  const note = { _id: new mongoose.Types.ObjectId(), text, at: new Date(), by: adminActor(req) };
  const saved = await withTransaction(async (session) => {
    await findVisible(id, session);
    const updated = await Order.findOneAndUpdate(
      { _id: id, [`notes.${MAX_NOTES - 1}`]: T({ $exists: false }) },
      { $push: { notes: note } },
      { new: true, session },
    );
    if (!updated) {
      throw AppError.unprocessable('NOTES_FULL', 'This order has too many notes', {
        field: 'text',
        params: { max: MAX_NOTES },
      });
    }
    await recordActivity(
      req,
      { action: 'order.note_added', target: { kind: 'order', id: updated._id } },
      { session },
    );
    return updated;
  });
  const team = await teamNames(saved);
  return { id: String(note._id), text: note.text, at: note.at, by: actorView(note.by, team) };
}
