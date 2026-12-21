import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { logger } from '../../config/logger.js';
import { PARCEL_BACK_REASONS, SHOPPER_CANCELLABLE } from '../../config/orders.js';
import { AppError } from '../../utils/AppError.js';
import { paginate } from '../../utils/pagination.js';
import { withTransaction } from '../../utils/transaction.js';
import { Customer } from '../account/customer.model.js';
import { Coupon } from '../coupons/coupon.model.js';
import * as payments from '../payments/payment.service.js';
import * as razorpay from '../payments/razorpay.js';
import { getSettings } from '../settings/settings.service.js';
import { notifyTeam } from '../notifications/notification.service.js';
import { sendOrderCancelledEmail } from './orderEmails.js';
import { invoiceView } from './invoice.service.js';
import { Order } from './order.model.js';
import { announceOrder, returnStock, stockAlerts, takeStock } from './orderEffects.js';
import { priceBag } from './pricing.service.js';
import { returnDays, returnsByOrder, returnsView } from '../returns/return.service.js';

export { alertTeam, returnStock } from './orderEffects.js';

const DAY = 86_400_000;

const notFound = () => AppError.notFound('ORDER_NOT_FOUND', 'Order not found');

/** "VS" + the date in India (yymmdd) + 4 random digits: VS2612154831. */
function newOrderNumber(now = Date.now()) {
  const day = new Date(now + 5.5 * 3600 * 1000).toISOString().slice(2, 10).replaceAll('-', '');
  return `VS${day}${crypto.randomInt(1000, 10000)}`;
}

/** "3–7" → { from, to } dates after the order. */
function deliveryWindow(createdAt, deliveryDays) {
  const [a, b = a] = String(deliveryDays).split('–').map(Number);
  const start = new Date(createdAt).getTime();
  return { from: new Date(start + a * DAY), to: new Date(start + b * DAY) };
}

/** An order as its shopper sees it: no team notes, no ids of team members. */
export function shopperOrder(order, { deliveryDays } = {}) {
  const o = order.toObject ? order.toObject() : order;
  return {
    number: o.number,
    createdAt: o.createdAt,
    status: o.status,
    payment: { method: o.payment.method, status: o.payment.status, channel: o.payment.channel },
    items: o.items.map((i) => ({
      id: String(i._id),
      slug: i.slug,
      name: i.name,
      category: i.category,
      image: i.image,
      size: i.size,
      color: i.color,
      quantity: i.quantity,
      price: i.price,
      mrp: i.mrp,
      gstRate: i.gstRate,
    })),
    totals: o.totals,
    coupon: o.coupon?.code ? { code: o.coupon.code, type: o.coupon.type } : null,
    address: o.address,
    history: o.history.map((h) => ({ status: h.status, at: h.at, by: h.by.kind })),
    cancellation: o.cancellation?.at
      ? {
          // The store's own reason ("suspected fake") is for the team only.
          reason:
            o.cancellation.by?.kind === 'customer' ||
            PARCEL_BACK_REASONS.includes(o.cancellation.reason)
              ? o.cancellation.reason
              : null,
          at: o.cancellation.at,
          by: o.cancellation.by?.kind,
        }
      : null,
    courier: o.courier?.trackingId ? o.courier : null,
    deliveredAt: o.deliveredAt,
    invoice: invoiceView(o),
    estimatedDelivery:
      deliveryDays && !['delivered', 'cancelled', 'expired'].includes(o.status)
        ? deliveryWindow(o.createdAt, deliveryDays)
        : null,
    canCancel: SHOPPER_CANCELLABLE.includes(o.status),
  };
}

const deliveryDays = async () => (await getSettings()).shipping.deliveryDays;

/** The shopper's checkout, priced by the server (nothing is saved). */
export async function quote(customer, body) {
  const priced = await priceBag({ customer, items: body.items, couponCode: body.couponCode });
  return { ...priced, online: { available: razorpay.isReady() } };
}

/**
 * POST /account/orders: places an order.
 *
 * In one transaction: re-price the bag from the database, check the coupon
 * and Cash on Delivery rules, take the pieces off stock (only if enough are
 * left: two shoppers can never buy the same last piece) and save the order.
 * The email goes after the transaction, so a slow mail server never holds
 * the stock or fails the order.
 *
 * Refuses, with the fresh prices in `details.quote` so the shop can show them:
 *   BAG_CHANGED (409)    something sold out or went off the store
 *   PRICE_CHANGED (409)  the total is not the one the shopper saw
 */
export async function placeOrder(customer, body, idempotencyKey) {
  if (idempotencyKey) {
    const done = await Order.findOne({ customer: customer._id, idempotencyKey });
    // A payment that ran out frees its key: the same checkout may try again.
    if (done?.status === 'expired') {
      await Order.updateOne({ _id: done._id }, { $set: { idempotencyKey: null } });
    } else if (done) {
      return { order: done, created: false };
    }
  }

  if (body.paymentMethod === 'online' && !razorpay.isReady()) {
    throw AppError.unprocessable(
      'PAYMENT_ONLINE_UNAVAILABLE',
      'Online payment is not available right now. Please choose Cash on Delivery.',
      { field: 'paymentMethod' },
    );
  }

  const saved = customer.addresses.id(body.addressId);
  if (!saved) {
    throw AppError.notFound('ADDRESS_NOT_FOUND', 'This address is no longer saved', {
      field: 'addressId',
    });
  }
  const address = saved.toObject();

  // An earlier payment this shopper left unfinished stops holding its pieces
  // (if it is paid after all, the payment takes them again or is refunded).
  await releaseUnpaid(customer);

  let order;
  let stockLeft;
  for (let attempt = 1; !order; attempt += 1) {
    try {
      ({ order, stockLeft } = await saveOrder(customer, body, address, idempotencyKey));
    } catch (err) {
      // The same checkout sent twice at once: the first one made the order.
      if (err?.code === 11000 && err.keyPattern?.idempotencyKey) {
        const done = await Order.findOne({ customer: customer._id, idempotencyKey });
        if (done) return { order: done, created: false };
      }
      // Two orders drew the same number (1 in 9,000 on one day): draw again.
      if (err?.code === 11000 && err.keyPattern?.number && attempt < 3) continue;
      throw err;
    }
  }

  // Online orders are announced once paid (payment.service settle()); their
  // pieces are held already, so a size running low is said at once.
  if (order.status === 'placed') announceOrder(order);
  stockAlerts(stockLeft);
  return { order, created: true };
}

async function releaseUnpaid(customer) {
  const unpaid = await Order.find(
    { customer: customer._id, status: 'pending_payment' },
    '_id number',
  ).lean();
  for (const o of unpaid) {
    await payments
      .expireOrder(o._id, 'a new checkout was started')
      .catch((err) => logger.warn({ err, order: o.number }, 'Could not release an unpaid order'));
  }
}

/**
 * The checkout's answer: the order, plus what Razorpay's window needs while
 * an online order waits for its payment.
 */
export async function placedView(customer, order) {
  if (order.status === 'pending_payment') {
    return { ...shopperOrder(order), checkout: await payments.startPayment(order) };
  }
  return getMyOrder(customer, order.number);
}

/** The transaction that prices, takes the stock and saves the order. → { order, stockLeft } */
function saveOrder(customer, body, address, idempotencyKey) {
  return withTransaction(async (session) => {
    const now = new Date();
    // Orders by one shopper, and orders using one code, run one at a time.
    await Customer.updateOne({ _id: customer._id }, { $set: { lastOrderAt: now } }, { session });

    const priced = await priceBag(
      { customer, items: body.items, couponCode: body.couponCode },
      session,
    );
    if (!priced.ok) {
      throw AppError.conflict('BAG_CHANGED', 'Some pieces in your bag have changed', {
        details: { quote: priced },
      });
    }
    if (body.couponCode && priced.couponProblem) {
      throw AppError.unprocessable(priced.couponProblem.code, 'This coupon cannot be used', {
        field: 'couponCode',
        params: priced.couponProblem.params,
        details: { quote: priced },
      });
    }
    const online = body.paymentMethod === 'online';
    // Cash on Delivery adds its charge; the shopper saw the total with it.
    const codFee = online ? 0 : priced.cod.fee;
    const total = priced.totals.total + codFee;
    if (total !== body.expectedTotal) {
      throw AppError.conflict('PRICE_CHANGED', 'The total has changed', {
        params: { total },
        details: { quote: priced },
      });
    }
    if (!online && !priced.cod.available) {
      throw AppError.unprocessable(priced.cod.reason.code, 'Cash on Delivery is not available', {
        field: 'paymentMethod',
        params: priced.cod.reason.params,
      });
    }
    if (priced.coupon) {
      await Coupon.updateOne(
        { code: priced.coupon.code },
        { $set: { lastOrderAt: now } },
        { session },
      );
    }

    const left = await takeStock(priced.lines, session);
    if (!left) {
      throw AppError.conflict('BAG_CHANGED', 'Some pieces in your bag have changed', {
        details: { quote: await priceBag({ customer, items: body.items }) },
      });
    }

    const by = { kind: 'customer', id: customer._id, name: customer.name };
    const [created] = await Order.create(
      [
        {
          number: newOrderNumber(now.getTime()),
          customer: customer._id,
          contact: {
            name: customer.name,
            email: customer.email,
            phone: customer.phone || address.phone,
          },
          items: priced.lines.map((l) => ({
            product: l.product,
            slug: l.slug,
            name: l.name,
            category: l.category,
            image: l.image,
            size: l.size,
            color: l.color,
            quantity: l.quantity,
            price: l.price,
            mrp: l.mrp,
            gstRate: l.gstRate,
          })),
          address: {
            name: address.name,
            phone: address.phone,
            email: address.email,
            line1: address.line1,
            line2: address.line2,
            landmark: address.landmark,
            city: address.city,
            state: address.state,
            pincode: address.pincode,
            type: address.type,
          },
          totals: {
            mrp: priced.totals.mrp,
            subtotal: priced.totals.subtotal,
            couponDiscount: priced.totals.couponDiscount,
            shipping: priced.totals.shipping,
            codFee,
            total,
          },
          coupon: priced.coupon
            ? { code: priced.coupon.code, type: priced.coupon.type }
            : { code: null, type: null },
          payment: { method: online ? 'online' : 'cod', status: 'pending' },
          // Online: the pieces wait for the payment, for a short time.
          status: online ? 'pending_payment' : 'placed',
          holdUntil: online ? payments.holdUntil(now.getTime()) : null,
          history: [{ status: online ? 'pending_payment' : 'placed', at: now, by }],
          idempotencyKey: idempotencyKey ?? null,
        },
      ],
      { session },
    );
    return { order: created, stockLeft: left };
  });
}

/** The shopper's orders, newest first (never their unfinished online payments). */
export async function listMyOrders(customer, { page, pageSize }) {
  const filter = {
    customer: customer._id,
    status: mongoose.trusted({ $nin: ['pending_payment', 'expired'] }),
  };
  const [result, days, keepDays] = await Promise.all([
    paginate(Order, filter, { page, pageSize, sort: { createdAt: -1 } }),
    deliveryDays(),
    returnDays(),
  ]);
  const returns = await returnsByOrder(result.items.map((o) => o._id));
  return {
    items: result.items.map((o) => ({
      ...shopperOrder(o, { deliveryDays: days }),
      ...returnsView(o, returns.get(String(o._id)) ?? [], keepDays),
    })),
    pagination: result.pagination,
  };
}

/** One of the shopper's own orders; someone else's is "not found", not "forbidden". */
export async function getMyOrder(customer, number) {
  const order = await Order.findOne({ number, customer: customer._id }).lean();
  if (!order || order.status === 'pending_payment' || order.status === 'expired') throw notFound();
  const [days, keepDays, returns] = await Promise.all([
    deliveryDays(),
    returnDays(),
    returnsByOrder([order._id]),
  ]);
  return {
    ...shopperOrder(order, { deliveryDays: days }),
    ...returnsView(order, returns.get(String(order._id)) ?? [], keepDays),
  };
}

/**
 * POST /account/orders/:number/cancel: the shopper cancels before the
 * parcel leaves. The status check and the change are one atomic update, so
 * a cancel racing the team's "shipped" can't both win; the stock goes back
 * in the same transaction.
 */
export async function cancelMyOrder(customer, number, { reason, note }) {
  const now = new Date();
  const by = { kind: 'customer', id: customer._id, name: customer.name };

  const order = await withTransaction(async (session) => {
    const current = await Order.findOne({ number, customer: customer._id }).session(session);
    if (!current || ['pending_payment', 'expired'].includes(current.status)) throw notFound();
    if (!SHOPPER_CANCELLABLE.includes(current.status)) {
      throw AppError.conflict(
        current.status === 'cancelled' ? 'ORDER_ALREADY_CANCELLED' : 'ORDER_NOT_CANCELLABLE',
        'This order can no longer be cancelled',
        { params: { status: current.status } },
      );
    }
    const paid = current.payment.status === 'paid';
    const updated = await Order.findOneAndUpdate(
      { _id: current._id, status: current.status, stockReturned: false },
      {
        $set: {
          status: 'cancelled',
          'payment.status': paid ? 'refund_due' : 'not_charged',
          cancellation: { reason, note, by, at: now },
          stockReturned: true,
        },
        $push: { history: { status: 'cancelled', at: now, by, note: '' } },
      },
      { new: true, session },
    );
    if (!updated) {
      throw AppError.conflict('ORDER_ALREADY_UPDATED', 'This order was just updated', {});
    }
    await returnStock(updated, session);
    return updated;
  });

  Promise.resolve()
    .then(() => sendOrderCancelledEmail(order))
    .catch((err) => logger.error({ err, order: order.number }, 'Cancel email failed'));
  payments.refundInBackground(order);
  notifyTeam('order_cancelled', order);
  return shopperOrder(order, { deliveryDays: await deliveryDays() });
}

/**
 * POST /store/orders/track: tracking without signing in. The order number
 * and the delivery phone must both match; the answer leaves out the address
 * and contact, so neither alone reveals anything. Same answer for a wrong
 * number and a wrong phone.
 */
export async function trackOrder({ number, phone }) {
  const order = await Order.findOne({ number }).lean();
  const matches =
    order &&
    !['pending_payment', 'expired'].includes(order.status) &&
    (order.address.phone === phone || order.contact.phone === phone);
  if (!matches) {
    throw AppError.notFound('ORDER_TRACK_NOT_FOUND', 'No order matches these details');
  }
  const days = await deliveryDays();
  const full = shopperOrder(order, { deliveryDays: days });
  return {
    number: full.number,
    createdAt: full.createdAt,
    status: full.status,
    payment: { method: full.payment.method },
    items: full.items.map(({ name, image, size, color, quantity }) => ({
      name,
      image,
      size,
      color,
      quantity,
    })),
    total: full.totals.total,
    history: full.history,
    courier: full.courier,
    deliveredAt: full.deliveredAt,
    estimatedDelivery: full.estimatedDelivery,
    shipTo: {
      name: order.address.name.split(' ')[0],
      city: order.address.city,
      pincode: order.address.pincode,
    },
  };
}
