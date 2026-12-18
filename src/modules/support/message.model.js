import mongoose from 'mongoose';

const { Schema } = mongoose;

/** What the message is about (the shop shows the words; saved as the code). */
export const MESSAGE_TOPICS = Object.freeze([
  'order',
  'returns',
  'payment',
  'size',
  'product',
  'other',
]);

/**
 *   new      not looked at yet
 *   replied  someone answered (by email, WhatsApp or phone)
 *   closed   nothing more to do
 */
export const MESSAGE_STATUSES = Object.freeze(['new', 'replied', 'closed']);

/** Kept this long, then removed by MongoDB (enough for any follow-up). */
export const KEEP_DAYS = 365;

/**
 * A message from the Contact page. Saved for the team's inbox in the admin
 * and emailed to the store's email (Settings → Store), with "Reply" going
 * to the shopper.
 */
const messageSchema = new Schema(
  {
    number: { type: String, required: true },
    name: { type: String, required: true, maxlength: 60 },
    phone: { type: String, required: true },
    email: { type: String, default: '' },
    orderNumber: { type: String, default: '' },
    topic: { type: String, enum: MESSAGE_TOPICS, required: true },
    message: { type: String, required: true, maxlength: 1000 },
    // Signed in when they wrote: their account, for the team to open.
    customer: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
    status: { type: String, enum: MESSAGE_STATUSES, default: 'new' },
    handledBy: {
      id: { type: Schema.Types.ObjectId, default: null },
      name: { type: String, default: '' },
      at: { type: Date, default: null },
    },
  },
  { timestamps: true, versionKey: false },
);

messageSchema.index({ number: 1 }, { unique: true });
messageSchema.index({ status: 1, createdAt: -1 });
messageSchema.index({ createdAt: 1 }, { expireAfterSeconds: KEEP_DAYS * 86_400 });

export const ContactMessage = mongoose.model('ContactMessage', messageSchema);
