import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * A shopper asking to be told when a sold-out size is back ("Notify me" on
 * the product page; created by the store in a later step). One document per
 * request; the admin sees them grouped by product and size.
 */
const stockAlertSchema = new Schema(
  {
    product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    size: { type: String, required: true, maxlength: 20 },
    phone: { type: String, maxlength: 10 },
    email: { type: String, maxlength: 254 },
    customer: { type: Schema.Types.ObjectId, ref: 'Customer' },
    notifiedAt: { type: Date, default: null },
    notifiedBy: { type: Schema.Types.ObjectId, ref: 'AdminUser' },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

stockAlertSchema.index({ product: 1, size: 1, notifiedAt: 1 });
stockAlertSchema.index({ notifiedAt: -1 });

export const StockAlert = mongoose.model('StockAlert', stockAlertSchema);
