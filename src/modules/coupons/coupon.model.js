import mongoose from 'mongoose';

export const COUPON_TYPES = Object.freeze(['percent', 'flat', 'shipping']);

/**
 * A discount code. Orders keep the code they used (not this id), so a code
 * that has been used can't be renamed or deleted, only turned off.
 *
 * Dates are Indian calendar days ("2026-12-25"); a code works from the
 * start of startsOn to the end of endsOn.
 */
const couponSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    type: { type: String, enum: COUPON_TYPES, required: true },
    // Percent (1-90) or rupees off; 0 for free delivery.
    value: { type: Number, default: 0 },
    // Largest discount a percent code gives, in rupees.
    maxDiscount: { type: Number, default: null },
    minOrder: { type: Number, default: 0 },
    startsOn: { type: String, default: null },
    endsOn: { type: String, default: null },
    // Total uses across all shoppers; null for no limit.
    usageLimit: { type: Number, default: null },
    oncePerCustomer: { type: Boolean, default: true },
    firstOrderOnly: { type: Boolean, default: false },
    // Suggested in the shopping bag; otherwise only works when typed.
    showInBag: { type: Boolean, default: true },
    active: { type: Boolean, default: true },
    // Written by every order that uses the code, in its transaction, so
    // orders racing for a limited code run one after the other.
    lastOrderAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false },
);

export const Coupon = mongoose.model('Coupon', couponSchema);
