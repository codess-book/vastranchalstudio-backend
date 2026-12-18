import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * A shopper's review of a product. New reviews wait as 'pending' until the
 * team approves them in the admin (Reviews); only approved ones show on the
 * shop and count in the product's stars (reviews.service.js refreshRating).
 */
const reviewSchema = new Schema(
  {
    product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    rating: { type: Number, min: 1, max: 5, required: true },
    title: { type: String, default: '', maxlength: 80 },
    body: { type: String, required: true, maxlength: 1000 },
    name: { type: String, required: true, maxlength: 60 },
    size: { type: String, default: '', maxlength: 20 },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  },
  { timestamps: true, versionKey: false },
);

reviewSchema.index({ product: 1, status: 1, createdAt: -1 });
reviewSchema.index({ status: 1, createdAt: 1 });

export const Review = mongoose.model('Review', reviewSchema);
