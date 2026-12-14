import mongoose from 'mongoose';

/**
 * Every upload the admin was allowed to make (POST /admin/media/sign), so
 * files uploaded but never saved can be found and removed (cleanup.js).
 * A record goes once the file is checked: kept because something uses it,
 * or deleted from Cloudinary because nothing does.
 */
const mediaUploadSchema = new mongoose.Schema(
  {
    publicId: { type: String, required: true, unique: true },
    kind: { type: String, enum: ['image', 'video'], required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

mediaUploadSchema.index({ createdAt: 1 });

export const MediaUpload = mongoose.model('MediaUpload', mediaUploadSchema);
