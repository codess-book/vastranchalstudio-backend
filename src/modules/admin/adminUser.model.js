import mongoose from 'mongoose';
import { ROLES } from '../../config/permissions.js';

const { Schema } = mongoose;

export const MEMBER_STATUSES = Object.freeze(['invited', 'active', 'deactivated']);

/**
 * A person who may sign in to the admin (the Team page). Separate from
 * shoppers: a different collection, sign-in and cookie, so a shopper
 * account can never become an admin by mistake.
 *
 *  - invited:     added by an owner, has not set a password yet.
 *  - active:      may sign in.
 *  - deactivated: sign-in turned off. Kept, so their history still shows.
 *
 * Secrets are hashed and never selected unless asked for (+passwordHash).
 */
const tokenFields = {
  // sha256 of the emailed link's token: a database leak gives no working links.
  tokenHash: { type: String, select: false },
  expiresAt: { type: Date },
};

const adminUserSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
    role: { type: String, enum: ROLES, required: true },
    status: { type: String, enum: MEMBER_STATUSES, default: 'invited' },
    passwordHash: { type: String, select: false },
    invite: { ...tokenFields, sentAt: { type: Date } },
    passwordReset: { ...tokenFields, requestedAt: { type: Date } },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'AdminUser' },
    joinedAt: { type: Date },
    lastSignInAt: { type: Date },
  },
  { timestamps: true, versionKey: false },
);

adminUserSchema.index({ email: 1 }, { unique: true });
adminUserSchema.index({ 'invite.tokenHash': 1 }, { sparse: true });
adminUserSchema.index({ 'passwordReset.tokenHash': 1 }, { sparse: true });

export const AdminUser = mongoose.model('AdminUser', adminUserSchema);
