/**
 * Order rules shared by checkout, the shopper's account and the admin.
 * Keep the statuses in step with the admin's src/features/orders/orderStatus.js
 * and the shop's src/features/checkout/orderStatus.js.
 */

/**
 * The life of an order:
 *   pending_payment  online payment started; stock is held for a short time
 *                    (PAYMENT_HOLD_MINUTES). Not shown to the team yet.
 *   placed           a new order (COD at once; online once paid). The team
 *                    checks it (and calls big COD orders) before confirming.
 *   confirmed → packed → shipped → out_for_delivery → delivered
 *   cancelled        by the shopper (until it ships) or the team; also a parcel
 *                    that never reached the shopper (PARCEL_BACK_REASONS).
 *   expired          an online payment that never finished; stock went back.
 */
export const ORDER_STATUSES = Object.freeze([
  'pending_payment',
  'placed',
  'confirmed',
  'packed',
  'shipped',
  'out_for_delivery',
  'delivered',
  'cancelled',
  'expired',
]);

/** Shoppers may cancel until the parcel leaves (same as the admin's rule). */
export const SHOPPER_CANCELLABLE = Object.freeze(['placed', 'confirmed', 'packed']);

/** Orders that count as real sales (coupon use, "first order", sold counts). */
export const COUNTED_STATUSES = Object.freeze(
  ORDER_STATUSES.filter((s) => !['pending_payment', 'cancelled', 'expired'].includes(s)),
);

/**
 * How the shopper pays. 'online' is Razorpay (UPI, card, net banking,
 * wallet: the exact method is saved once paid, in payment.method).
 */
export const PAYMENT_METHODS = Object.freeze(['cod', 'online']);

/**
 *   pending      COD not yet collected, or online not yet paid
 *   paid         money received (online at checkout; COD when delivered)
 *   not_charged  cancelled before any money moved
 *   refund_due   paid, then cancelled or returned: the refund is owed
 *   refunded     refund sent
 */
export const PAYMENT_STATUSES = Object.freeze([
  'pending',
  'paid',
  'not_charged',
  'refund_due',
  'refunded',
]);

/** Why a shopper cancels (the shop shows these words; saved as the code). */
export const SHOPPER_CANCEL_REASONS = Object.freeze([
  'changed_mind',
  'ordered_by_mistake',
  'found_cheaper',
  'delivery_too_late',
  'change_address',
  'other',
]);

/** A bag holds at most this many lines, and this many of one piece. */
export const MAX_ORDER_LINES = 20;
export const MAX_LINE_QUANTITY = 10;

/** How long an unfinished online payment holds the stock. */
export const PAYMENT_HOLD_MINUTES = 30;

/** How often the server checks unfinished payments and owed refunds. */
export const PAYMENT_SWEEP_MINUTES = 5;
/** Refund tries before the team is left to sort it out in Razorpay. */
export const MAX_REFUND_ATTEMPTS = 3;

/**
 * Cash on Delivery only for shoppers whose email is confirmed: fake COD
 * orders (returned unopened, paid shipping both ways) are the biggest loss
 * for small Indian stores. Online payment works for everyone.
 */
export const COD_NEEDS_CONFIRMED_EMAIL = true;

/**
 * GST on apparel (rates from 22 Sep 2025): 5% when a piece sells for up to
 * ₹2,500, 18% above it; delivery charges 18%. Prices on the site include GST.
 * Same as the shop's and admin's config.
 */
export const GST = Object.freeze({ lowRate: 5, highRate: 18, threshold: 2500, shippingRate: 18 });
export const gstRateFor = (unitPrice) => (unitPrice > GST.threshold ? GST.highRate : GST.lowRate);

/**
 * The team's path for an order: each status can only move to the next one
 * (no skipping from packed to delivered, no going back). Cancelling is its
 * own action, allowed until the parcel leaves (STORE_CANCELLABLE).
 */
export const ORDER_FLOW = Object.freeze([
  'placed',
  'confirmed',
  'packed',
  'shipped',
  'out_for_delivery',
  'delivered',
]);
export const nextStatus = (status) => {
  const i = ORDER_FLOW.indexOf(status);
  return i >= 0 && i < ORDER_FLOW.length - 1 ? ORDER_FLOW[i + 1] : null;
};

/** The team may cancel until the courier has the parcel (same as shoppers). */
export const STORE_CANCELLABLE = SHOPPER_CANCELLABLE;

/** Why the store cancels (the admin shows these words; saved as the code). */
export const STORE_CANCEL_REASONS = Object.freeze([
  'out_of_stock',
  'customer_asked',
  'unreachable',
  'not_serviceable',
  'suspected_fake',
  'other',
]);

/**
 * After it shipped: the parcel did not reach the shopper ("RTO"). The order
 * ends as cancelled with one of these reasons, so it stops counting as a sale.
 */
export const PARCEL_BACK_STATUSES = Object.freeze(['shipped', 'out_for_delivery']);
export const PARCEL_BACK_REASONS = Object.freeze(['refused', 'undelivered', 'lost']);

/** Team notes on an order: never shown to the shopper. */
export const NOTE_MAX_LENGTH = 500;
export const MAX_NOTES = 100;

/** Orders moved in one go from the list (select several → "Mark packed"). */
export const MAX_BULK_ORDERS = 50;
