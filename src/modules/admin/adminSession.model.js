import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One signed-in browser. The cookie holds a random token; only its sha256
 * is stored, so a database leak can't be used to sign in. Deleting the
 * document signs that browser out at once (sign-out, password reset,
 * sign-in turned off). MongoDB removes expired ones by itself.
 */
const adminSessionSchema = new Schema(
  {
    tokenHash: { type: String, required: true },
    admin: { type: Schema.Types.ObjectId, ref: 'AdminUser', required: true },
    remember: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true },
    lastUsedAt: { type: Date, default: Date.now },
    userAgent: { type: String, maxlength: 300 },
    ip: { type: String, maxlength: 64 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

adminSessionSchema.index({ tokenHash: 1 }, { unique: true });
adminSessionSchema.index({ admin: 1 });
adminSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AdminSession = mongoose.model('AdminSession', adminSessionSchema);
