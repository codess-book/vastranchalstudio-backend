import mongoose from 'mongoose';
import { registerMediaUser } from '../../services/media/index.js';

/**
 * One document per part of the website the team writes: 'home' (banners),
 * 'lookbook' and 'pages' (about, FAQs, policies). Each is read and saved
 * whole, and checked by its zod schema on the way in (content.schemas.js),
 * so `data` is free-form here.
 *
 * `media` lists every Cloudinary publicId inside `data`, so a photo still in
 * use is never deleted and replaced ones are.
 */
const siteContentSchema = new mongoose.Schema(
  {
    _id: { type: String, enum: ['home', 'lookbook', 'pages'] },
    data: { type: mongoose.Schema.Types.Mixed, required: true },
    media: { type: [String], default: [] },
  },
  { timestamps: true, versionKey: false, minimize: false },
);

siteContentSchema.index({ media: 1 });

export const SiteContent = mongoose.model('SiteContent', siteContentSchema);

registerMediaUser((publicId) => SiteContent.exists({ media: publicId }));

/** Every { publicId } found anywhere inside a value. */
export function mediaIn(value, found = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) mediaIn(item, found);
  } else if (value && typeof value === 'object') {
    if (typeof value.publicId === 'string') found.add(value.publicId);
    for (const item of Object.values(value)) mediaIn(item, found);
  }
  return found;
}
