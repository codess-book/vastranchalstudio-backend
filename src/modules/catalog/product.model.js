import mongoose from 'mongoose';
import { BADGES, COLORS, PRODUCT_STATUSES } from '../../config/catalog.js';
import { registerMediaUser } from '../../services/media/index.js';
import { imageFields } from './media.fields.js';

const { Schema } = mongoose;

/**
 * A product the store sells.
 *  - active: live on the store. draft: being prepared. hidden: taken off
 *    the store but kept (it may be in old orders).
 *  - sizes: each size has its own stock. Prices are whole rupees, GST included.
 */
const productSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, maxlength: 80 },
    category: { type: String, ref: 'Category', required: true },
    status: { type: String, enum: PRODUCT_STATUSES, default: 'draft' },
    images: { type: [imageFields], default: [] },
    price: { type: Number, required: true, min: 1 },
    mrp: { type: Number, required: true, min: 1 },
    sizes: {
      type: [
        new Schema(
          { size: { type: String, required: true }, stock: { type: Number, min: 0, default: 0 } },
          { _id: false },
        ),
      ],
      default: [],
    },
    colors: { type: [{ type: String, enum: COLORS }], default: [] },
    badge: { type: String, enum: BADGES, default: '' },
    bestseller: { type: Boolean, default: false },
    // From approved reviews (reviews.service.js refreshRating), for cards and sorting.
    rating: {
      average: { type: Number, default: 0 },
      count: { type: Number, default: 0 },
    },
    description: { type: String, default: '', maxlength: 2000 },
    specs: {
      type: [new Schema({ label: String, value: String }, { _id: false })],
      default: [],
    },
  },
  { timestamps: true, versionKey: false },
);

productSchema.index({ slug: 1 }, { unique: true });
productSchema.index({ category: 1, status: 1 });
productSchema.index({ status: 1, updatedAt: -1 });
productSchema.index({ 'images.publicId': 1 });

export const Product = mongoose.model('Product', productSchema);

registerMediaUser((publicId) => Product.exists({ 'images.publicId': publicId }));
