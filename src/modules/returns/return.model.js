import mongoose from 'mongoose';
import { RETURN_REASONS, RETURN_REJECT_REASONS, RETURN_STATUSES } from '../../config/returns.js';
import { registerMediaUser } from '../../services/media/index.js';

const { Schema } = mongoose;

/** Who did something to the return: the shopper, a team member or the system. */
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
    status: { type: String, enum: RETURN_STATUSES, required: true },
    at: { type: Date, required: true },
    by: { type: actorSchema, required: true },
  },
  { _id: false },
);

const photoSchema = new Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
  },
  { _id: false },
);

/**
 * A return of one order line (config/returns.js has the rules).
 *
 *  - number: what people see ("R2612174831"), not sequential.
 *  - item: a copy of the order line, with how many go back and why.
 *  - refundAmount: worked out by the server: what was paid for these
 *    pieces, less their share of a coupon. Delivery is not refunded.
 *  - refundTo: 'original' (paid online: back through Razorpay) or 'upi'
 *    (Cash on Delivery: the team sends it to the shopper's UPI ID).
 *  - refund: id is Razorpay's refund id (online) and reference the UPI
 *    transaction number (COD). status: pending | processed | failed. A
 *    failed Razorpay refund is retried by the payment sweep, then the team acts.
 *  - restocked: the piece went back on sale after the check.
 */
const returnSchema = new Schema(
  {
    number: { type: String, required: true },
    order: {
      id: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
      number: { type: String, required: true },
    },
    customer: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    item: {
      line: { type: Schema.Types.ObjectId, required: true },
      product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
      name: { type: String, required: true },
      image: { type: String, default: null },
      size: { type: String, required: true },
      color: { type: String, default: null },
      price: { type: Number, required: true, min: 0 },
      quantity: { type: Number, required: true, min: 1 },
      reason: { type: String, enum: RETURN_REASONS, required: true },
    },
    comment: { type: String, default: '' },
    photos: { type: [photoSchema], default: [] },
    refundAmount: { type: Number, required: true, min: 0 },
    refundTo: { type: String, enum: ['original', 'upi'], required: true },
    upi: { type: String, default: null },
    status: { type: String, enum: RETURN_STATUSES, required: true },
    history: { type: [historySchema], default: [] },
    rejection: {
      reason: { type: String, enum: [...RETURN_REJECT_REASONS, null], default: null },
      message: { type: String, default: '' },
    },
    restocked: { type: Boolean, default: false },
    refund: {
      id: { type: String, default: null },
      reference: { type: String, default: null },
      status: { type: String, default: null },
      attempts: { type: Number, default: 0 },
      startedAt: { type: Date, default: null },
      doneAt: { type: Date, default: null },
    },
  },
  { timestamps: true, versionKey: 'version', optimisticConcurrency: true },
);

returnSchema.index({ number: 1 }, { unique: true });
returnSchema.index({ 'order.id': 1 });
returnSchema.index({ customer: 1, createdAt: -1 });
returnSchema.index({ status: 1, createdAt: 1 });
returnSchema.index({ createdAt: -1 });
returnSchema.index(
  { 'refund.id': 1 },
  { partialFilterExpression: { 'refund.id': { $type: 'string' } } },
);
returnSchema.index(
  { 'refund.status': 1 },
  { partialFilterExpression: { refundTo: 'original', status: 'completed' } },
);

export const Return = mongoose.model('Return', returnSchema);

// The shopper's photos stay on Cloudinary while a return keeps them.
registerMediaUser((publicId) => Return.exists({ 'photos.publicId': publicId }));
