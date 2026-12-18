import mongoose from 'mongoose';
import { INDIAN_STATES } from '../../config/settings.js';
import {
  NOTE_MAX_LENGTH,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
} from '../../config/orders.js';

const { Schema } = mongoose;

/**
 * One line of an order: a copy of the product as it was sold. Later edits
 * to the product (name, price, photos) never change an order.
 * Money is whole rupees, GST included; gstRate is the % in that price.
 */
const lineSchema = new Schema(
  {
    product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    slug: { type: String, required: true },
    name: { type: String, required: true },
    category: { type: String, required: true },
    image: { type: String, default: null },
    size: { type: String, required: true },
    color: { type: String, default: null },
    quantity: { type: Number, required: true, min: 1 },
    price: { type: Number, required: true, min: 0 },
    mrp: { type: Number, required: true, min: 0 },
    gstRate: { type: Number, required: true },
  },
  { _id: true },
);

/** Where it goes: a copy of the shopper's address at the time of the order. */
const addressSchema = new Schema(
  {
    name: { type: String, required: true },
    phone: { type: String, required: true },
    email: { type: String, default: '' },
    line1: { type: String, required: true },
    line2: { type: String, required: true },
    landmark: { type: String, default: '' },
    city: { type: String, required: true },
    state: { type: String, required: true, enum: INDIAN_STATES },
    pincode: { type: String, required: true },
    type: { type: String, default: 'home' },
  },
  { _id: false },
);

/** Who did something to the order: the shopper, a team member or the system. */
const actorSchema = new Schema(
  {
    kind: { type: String, enum: ['customer', 'admin', 'system'], required: true },
    id: { type: Schema.Types.ObjectId, default: null },
    name: { type: String, default: '' },
  },
  { _id: false },
);

const historySchema = new Schema(
  {
    status: { type: String, enum: ORDER_STATUSES, required: true },
    at: { type: Date, required: true },
    by: { type: actorSchema, required: true },
    note: { type: String, default: '' },
  },
  { _id: false },
);

/** A team note: for the team only, never shown to the shopper. */
const noteSchema = new Schema(
  {
    text: { type: String, required: true, maxlength: NOTE_MAX_LENGTH },
    at: { type: Date, required: true },
    by: { type: actorSchema, required: true },
  },
  { _id: true },
);

/**
 * A shopper's order.
 *
 *  - number: what people see and say on the phone ("VS2612154831"). Not
 *    sequential, so one order number does not reveal how many there are or
 *    let anyone guess another; every lookup also checks whose order it is.
 *  - totals are worked out by the server (pricing.service.js), never taken
 *    from the browser.
 *  - stockReturned: set once the pieces go back to stock (cancelled,
 *    expired), so they can never be added back twice.
 *  - idempotencyKey: the browser sends one key per checkout attempt; a
 *    repeated request (double click, retry after a timeout) returns the
 *    order already made instead of making a second one.
 */
const orderSchema = new Schema(
  {
    number: { type: String, required: true },
    customer: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    contact: {
      name: { type: String, required: true },
      email: { type: String, required: true },
      phone: { type: String, required: true },
    },
    items: {
      type: [lineSchema],
      validate: [(list) => list.length > 0, 'ORDER_EMPTY'],
    },
    address: { type: addressSchema, required: true },
    totals: {
      mrp: { type: Number, required: true },
      subtotal: { type: Number, required: true },
      couponDiscount: { type: Number, default: 0 },
      shipping: { type: Number, default: 0 },
      // Cash on Delivery charge (Settings → Shipping); 0 for online payments.
      codFee: { type: Number, default: 0 },
      total: { type: Number, required: true },
    },
    coupon: {
      code: { type: String, default: null },
      type: { type: String, default: null },
    },
    payment: {
      method: { type: String, enum: PAYMENT_METHODS, required: true },
      status: { type: String, enum: PAYMENT_STATUSES, default: 'pending' },
      // Filled by the payment gateway (online): its order and payment ids,
      // and how the shopper paid (upi, card, netbanking, wallet).
      gatewayOrderId: { type: String, default: null },
      gatewayPaymentId: { type: String, default: null },
      channel: { type: String, default: null },
      paidAt: { type: Date, default: null },
      // Money going back (online payments only). id: Razorpay's refund id.
      // status: pending | processed | failed. A failed try is retried by the
      // payment sweep, at most MAX_REFUND_ATTEMPTS times; then the team acts.
      refund: {
        id: { type: String, default: null },
        status: { type: String, default: null },
        attempts: { type: Number, default: 0 },
        startedAt: { type: Date, default: null },
        doneAt: { type: Date, default: null },
        // Sent by the team outside Razorpay (UPI / bank) after Razorpay kept
        // refusing: its transaction number. The sweep never tries again then.
        reference: { type: String, default: null },
      },
    },
    status: { type: String, enum: ORDER_STATUSES, required: true },
    history: { type: [historySchema], default: [] },
    cancellation: {
      reason: { type: String, default: null },
      note: { type: String, default: '' },
      by: { type: actorSchema, default: null },
      at: { type: Date, default: null },
    },
    courier: {
      name: { type: String, default: null },
      trackingId: { type: String, default: null },
    },
    deliveredAt: { type: Date, default: null },
    // The tax invoice, given when the parcel ships (invoice.service.js): its
    // number in the year's series, the date, and the seller as it was then.
    invoice: {
      number: { type: String, default: null },
      date: { type: Date, default: null },
      seller: {
        name: { type: String, default: null },
        gstin: { type: String, default: null },
        address: { type: Object, default: null },
      },
    },
    notes: { type: [noteSchema], default: [] },
    // Online payments not finished by then give their stock back.
    holdUntil: { type: Date, default: null },
    stockReturned: { type: Boolean, default: false },
    // Pieces asked back so far (returns.service touches it to keep two requests apart).
    returnCount: { type: Number, default: 0 },
    idempotencyKey: { type: String, default: null },
  },
  { timestamps: true, versionKey: 'version', optimisticConcurrency: true },
);

orderSchema.index({ number: 1 }, { unique: true });
orderSchema.index({ customer: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: 1 });
orderSchema.index({ createdAt: -1 });
orderSchema.index({ 'contact.phone': 1 });
orderSchema.index({ 'address.phone': 1 });
orderSchema.index({ 'coupon.code': 1, status: 1 });
orderSchema.index({ 'items.product': 1, createdAt: -1 });
orderSchema.index(
  { customer: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);
orderSchema.index({ holdUntil: 1 }, { partialFilterExpression: { status: 'pending_payment' } });
orderSchema.index(
  { 'payment.gatewayOrderId': 1 },
  { partialFilterExpression: { 'payment.gatewayOrderId': { $type: 'string' } } },
);
orderSchema.index({ 'payment.status': 1, 'payment.method': 1 });
orderSchema.index(
  { 'invoice.number': 1 },
  { unique: true, partialFilterExpression: { 'invoice.number': { $type: 'string' } } },
);

export const Order = mongoose.model('Order', orderSchema);
