import mongoose from 'mongoose';
import { CATEGORY_GROUPS, SIZE_SETS } from '../../config/catalog.js';
import { registerMediaUser } from '../../services/media/index.js';
import { imageFields } from './media.fields.js';

const { Schema } = mongoose;

/**
 * A store category (Sarees, Dresses...). Its id is its web address
 * (/collections/sarees), which never changes once made, so links shared on
 * Instagram keep working; products point to it by that id.
 *
 * The menu, the moving category names and "Shop by category" on the home
 * page follow `position` within each group.
 */
const categorySchema = new Schema(
  {
    _id: { type: String },
    label: { type: String, required: true, trim: true, maxlength: 40 },
    // Lowercase label: no two categories may share a name, whatever the case.
    labelKey: { type: String, required: true, select: false },
    group: { type: String, enum: CATEGORY_GROUPS, required: true },
    sizeSet: { type: String, enum: Object.keys(SIZE_SETS), required: true },
    description: { type: String, default: '', maxlength: 300 },
    cover: { type: imageFields, default: null },
    visible: { type: Boolean, default: true },
    onHome: { type: Boolean, default: false },
    sizeChart: {
      note: { type: String, default: '' },
      // [{ title, columns: ['Size', 'Bust (in)'], rows: [['S', 34], ['M', 36]] }]
      tables: { type: [Schema.Types.Mixed], default: [] },
    },
    position: { type: Number, required: true },
  },
  { timestamps: true, versionKey: false },
);

categorySchema.index({ labelKey: 1 }, { unique: true });
categorySchema.index({ group: 1, position: 1 });
categorySchema.index({ 'cover.publicId': 1 }, { sparse: true });

export const Category = mongoose.model('Category', categorySchema);

registerMediaUser((publicId) => Category.exists({ 'cover.publicId': publicId }));
