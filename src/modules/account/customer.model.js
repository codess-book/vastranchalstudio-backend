import mongoose from 'mongoose';
import { COD_OFF_REASONS, CUSTOMER_NOTE_MAX } from '../../config/customers.js';
import { INDIAN_STATES } from '../../config/settings.js';

const { Schema } = mongoose;

// deleted: the shopper erased their account (accountDeletion.js); kept only so
// their past orders still point at something.
export const CUSTOMER_STATUSES = Object.freeze(['active', 'blocked', 'deleted']);
export const GENDERS = Object.freeze(['female', 'male', 'other']);
export const ADDRESS_TYPES = Object.freeze(['home', 'work', 'other']);
export const MAX_ADDRESSES = 10;
export const MAX_WISHLIST = 200;

/** A delivery address, the same fields as the shop's address form. */
const addressSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    phone: { type: String, required: true, match: /^[6-9]\d{9}$/ },
    email: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
    pincode: { type: String, required: true, match: /^[1-9]\d{5}$/ },
    line1: { type: String, required: true, trim: true, maxlength: 120 },
    line2: { type: String, required: true, trim: true, maxlength: 120 },
    landmark: { type: String, trim: true, maxlength: 80, default: '' },
    city: { type: String, required: true, trim: true, maxlength: 60 },
    state: { type: String, required: true, enum: INDIAN_STATES },
    type: { type: String, enum: ADDRESS_TYPES, default: 'home' },
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true },
);

const wishlistItemSchema = new Schema(
  {
    product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    addedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

/**
 * A shopper's account. Separate from team members (AdminUser): its own
 * collection, sign-in and cookie, so a shopper can never reach the admin.
 *
 *  - email is how people sign in (with a password, or with Google).
 *  - phone is kept for delivery and for sign-in by OTP later; it is not
 *    verified yet, so it is not unique and nobody can "claim" a number.
 *  - blocked: the team turned sign-in off (fraud, abuse). Kept for orders.
 *
 * Secrets are hashed and never selected unless asked for (+passwordHash).
 */
const customerSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
    phone: { type: String, match: /^[6-9]\d{9}$/ },
    passwordHash: { type: String, select: false },
    // Says whether there is a password without reading the hash.
    passwordSetAt: { type: Date },
    // Google's id for the person (not a secret), once they used "Continue with Google".
    googleId: { type: String },
    // When the person proved they read this inbox (Google, or a reset link).
    emailVerifiedAt: { type: Date },
    gender: { type: String, enum: GENDERS },
    birthday: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    status: { type: String, enum: CUSTOMER_STATUSES, default: 'active' },
    addresses: {
      type: [addressSchema],
      validate: [(list) => list.length <= MAX_ADDRESSES, 'ADDRESS_LIMIT'],
    },
    wishlist: { type: [wishlistItemSchema], default: [] },
    // The "confirm your email" email: a link, and a 6-digit code to type at checkout.
    emailVerify: {
      tokenHash: { type: String, select: false },
      expiresAt: { type: Date },
      codeHash: { type: String, select: false },
      codeExpiresAt: { type: Date },
      codeTries: { type: Number },
      sentAt: { type: Date },
    },
    passwordReset: {
      // sha256 of the emailed link's token: a database leak gives no working links.
      tokenHash: { type: String, select: false },
      expiresAt: { type: Date },
      requestedAt: { type: Date },
    },
    lastSignInAt: { type: Date },
    // Written by every order in its transaction, so two orders placed at the
    // same moment by one shopper run one after the other ("first order
    // only" and "once per shopper" coupons can't both pass).
    lastOrderAt: { type: Date },
    deletedAt: { type: Date },
    // The team turned Cash on Delivery off for this person (refused parcels,
    // fake details). Checkout then offers online payment only.
    codOff: {
      type: new Schema(
        {
          reason: { type: String, enum: COD_OFF_REASONS, required: true },
          by: { id: Schema.Types.ObjectId, name: String, role: String },
          at: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    // For the team only, never shown to the shopper.
    notes: {
      type: [
        new Schema(
          {
            text: { type: String, required: true, maxlength: CUSTOMER_NOTE_MAX },
            at: { type: Date, required: true },
            by: { id: Schema.Types.ObjectId, name: String, role: String },
          },
          { _id: true },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);

customerSchema.index({ email: 1 }, { unique: true });
customerSchema.index({ phone: 1 }, { sparse: true });
customerSchema.index(
  { googleId: 1 },
  { unique: true, partialFilterExpression: { googleId: { $type: 'string' } } },
);
customerSchema.index({ 'passwordReset.tokenHash': 1 }, { sparse: true });
customerSchema.index({ 'emailVerify.tokenHash': 1 }, { sparse: true });
customerSchema.index({ 'wishlist.product': 1 });
customerSchema.index({ createdAt: -1 });

export const Customer = mongoose.model('Customer', customerSchema);
