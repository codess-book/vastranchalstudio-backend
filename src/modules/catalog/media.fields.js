import mongoose from 'mongoose';

/** How a Cloudinary photo is stored on a document. */
export const imageFields = new mongoose.Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    alt: { type: String, default: '' },
    width: Number,
    height: Number,
  },
  { _id: false },
);
