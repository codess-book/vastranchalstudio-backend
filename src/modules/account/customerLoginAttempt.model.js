import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Failed shopper sign-ins per email, for the lockout (utils/lockout.js).
 * Separate from the team's, so neither can lock the other out. Kept for
 * emails without an account too, so the answer never says which exist.
 */
const customerLoginAttemptSchema = new Schema(
  {
    email: { type: String, required: true, maxlength: 254 },
    count: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    expireAt: { type: Date, required: true },
  },
  { versionKey: false },
);

customerLoginAttemptSchema.index({ email: 1 }, { unique: true });
customerLoginAttemptSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const CustomerLoginAttempt = mongoose.model(
  'CustomerLoginAttempt',
  customerLoginAttemptSchema,
);
