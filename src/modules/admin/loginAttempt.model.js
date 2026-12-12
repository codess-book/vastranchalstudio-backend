import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Failed admin sign-ins per email, for the lockout (5 tries, then 15
 * minutes). Kept for emails that aren't on the team too, so the answer
 * never tells a stranger which emails exist. Removed by MongoDB once
 * expireAt passes (the code also ignores a record past it).
 */
const loginAttemptSchema = new Schema(
  {
    email: { type: String, required: true, maxlength: 254 },
    count: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    expireAt: { type: Date, required: true },
  },
  { versionKey: false },
);

loginAttemptSchema.index({ email: 1 }, { unique: true });
loginAttemptSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const LoginAttempt = mongoose.model('LoginAttempt', loginAttemptSchema);
