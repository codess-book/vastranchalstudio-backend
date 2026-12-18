import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Something the team should know about, shown under the bell in the admin.
 *
 *  - type: what happened (NOTIFICATION_TYPES); the admin writes the words in
 *    the reader's language from it and `data`.
 *  - permission: only team members who have it see this one.
 *  - readBy: who has opened it; dismissedBy: who cleared it from their own
 *    list (it stays for the rest of the team).
 *  - Old ones go away by themselves after KEEP_DAYS.
 */
export const NOTIFICATION_TYPES = Object.freeze([
  'order_placed', // a new order to confirm (COD at once, online once paid)
  'order_cancelled', // the shopper cancelled
  'refund_failed', // Razorpay refused a refund several times: sort it out by hand
  'paid_sold_out', // paid after the hold, pieces gone: money sent back
  'stock_low', // a size just dropped to LOW_STOCK or fewer pieces
  'stock_out', // a size just sold out
  'return_requested', // a shopper asked to return a piece: review it
  'return_refund_failed', // Razorpay refused a return's refund several times
  'contact_message', // a message from the Contact page
  'review_pending', // a shopper wrote a review: approve or reject it
]);

export const KEEP_DAYS = 60;

const notificationSchema = new Schema(
  {
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    permission: { type: String, required: true },
    order: {
      id: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
      number: { type: String, default: null },
    },
    returnRequest: {
      id: { type: Schema.Types.ObjectId, ref: 'Return', default: null },
      number: { type: String, default: null },
      item: { type: String, default: null },
    },
    message: {
      id: { type: Schema.Types.ObjectId, ref: 'ContactMessage', default: null },
      number: { type: String, default: null },
      topic: { type: String, default: null },
    },
    product: {
      id: { type: Schema.Types.ObjectId, ref: 'Product', default: null },
      name: { type: String, default: null },
      size: { type: String, default: null },
      stock: { type: Number, default: null },
    },
    // Just what the line needs: no address, email or phone.
    data: {
      customer: { type: String, default: '' },
      city: { type: String, default: '' },
      total: { type: Number, default: 0 },
      method: { type: String, default: null },
      items: { type: Number, default: 0 },
    },
    readBy: { type: [Schema.Types.ObjectId], default: [] },
    dismissedBy: { type: [Schema.Types.ObjectId], default: [] },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

// Also serves newest-first lists (read backwards).
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: KEEP_DAYS * 86_400 });

export const Notification = mongoose.model('Notification', notificationSchema);
