import mongoose from 'mongoose';
import { registerMediaUser } from '../../services/media/index.js';
import { imageFields } from '../catalog/media.fields.js';

const { Schema } = mongoose;

/**
 * A "Watch & shop" video on the home page, with the products in it.
 * The video is on Cloudinary; the store plays its phone-sized copy
 * (REEL_VIDEO in services/media).
 */
const reelSchema = new Schema(
  {
    video: {
      type: new Schema(
        {
          url: { type: String, required: true },
          publicId: { type: String, required: true },
          width: Number,
          height: Number,
          duration: Number,
          size: Number,
        },
        { _id: false },
      ),
      required: true,
    },
    poster: { type: imageFields, default: null },
    caption: { type: String, required: true, maxlength: 80 },
    instagramUrl: { type: String, default: '' },
    // In order: the first is the one on the video's card.
    products: { type: [{ type: Schema.Types.ObjectId, ref: 'Product' }], default: [] },
    visible: { type: Boolean, default: true },
    position: { type: Number, required: true },
  },
  { timestamps: true, versionKey: false },
);

reelSchema.index({ position: 1 });
reelSchema.index({ 'video.publicId': 1 });
reelSchema.index({ 'poster.publicId': 1 }, { sparse: true });

export const Reel = mongoose.model('Reel', reelSchema);

registerMediaUser(async (publicId) =>
  Boolean(
    (await Reel.exists({ 'video.publicId': publicId })) ||
    (await Reel.exists({ 'poster.publicId': publicId })),
  ),
);
