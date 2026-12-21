import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * What India Post said about a pincode, kept so the same pincode is asked
 * about once, and the shop still knows it when India Post's site is down.
 * MongoDB removes a row at expireAt; it is then asked about again.
 */
const pincodeSchema = new Schema(
  {
    _id: { type: String, match: /^[1-9]\d{5}$/ },
    // false: India Post does not know this pincode.
    found: { type: Boolean, required: true },
    city: { type: String, default: '' },
    state: { type: String, default: null },
    expireAt: { type: Date, required: true },
  },
  { versionKey: false },
);

pincodeSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const Pincode = mongoose.model('Pincode', pincodeSchema);
