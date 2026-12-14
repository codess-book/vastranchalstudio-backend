import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One signed-in browser or phone. Works like the team's sessions
 * (admin/adminSession.model.js): the cookie holds a random token and only
 * its sha256 is stored; deleting the document signs that device out.
 * MongoDB removes expired ones by itself.
 */
const customerSessionSchema = new Schema(
  {
    tokenHash: { type: String, required: true },
    customer: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    expiresAt: { type: Date, required: true },
    lastUsedAt: { type: Date, default: Date.now },
    userAgent: { type: String, maxlength: 300 },
    ip: { type: String, maxlength: 64 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

customerSessionSchema.index({ tokenHash: 1 }, { unique: true });
customerSessionSchema.index({ customer: 1 });
customerSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const CustomerSession = mongoose.model('CustomerSession', customerSessionSchema);
