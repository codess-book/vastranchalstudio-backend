import mongoose from 'mongoose';

const { Schema } = mongoose;

/** Kept 3 years. Orders keep their own timeline for as long as the order exists. */
const RETENTION_SECONDS = 3 * 365 * 24 * 60 * 60;

/**
 * Who did what, and when: the audit trail behind order and return timelines
 * and team changes. People are stored by id, never by name, so a renamed or
 * removed team member still shows correctly, in any language.
 *
 *   action: 'order.shipped', 'team.role_changed', 'product.deleted', ...
 *   data:   small facts the screen needs, e.g. { from: 'staff', to: 'manager' }
 */
const activitySchema = new Schema(
  {
    actor: {
      kind: { type: String, enum: ['admin', 'customer', 'system'], required: true },
      id: { type: Schema.Types.ObjectId },
    },
    action: { type: String, required: true, maxlength: 60 },
    target: {
      kind: { type: String, required: true, maxlength: 40 },
      // A database id, or a web address for things named by one (categories).
      id: { type: Schema.Types.Mixed, required: true },
    },
    data: { type: Schema.Types.Mixed },
    requestId: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

activitySchema.index({ 'target.kind': 1, 'target.id': 1, createdAt: -1 });
activitySchema.index({ 'actor.id': 1, createdAt: -1 });
activitySchema.index({ createdAt: 1 }, { expireAfterSeconds: RETENTION_SECONDS });

export const Activity = mongoose.model('Activity', activitySchema);
