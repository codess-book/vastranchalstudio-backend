import mongoose from 'mongoose';

/**
 * The store's settings: one document, one key per section (store, legal,
 * shipping, returns, topBar, customers). Each section is checked by its zod
 * schema (settings.schemas.js) and saved whole.
 */
const settingsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: 'store' },
    sections: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, versionKey: false, minimize: false },
);

export const Settings = mongoose.model('Settings', settingsSchema);
