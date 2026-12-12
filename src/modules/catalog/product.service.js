import mongoose from 'mongoose';
import { LOW_STOCK } from '../../config/catalog.js';
import { releaseMedia } from '../../services/media/index.js';
import { AppError } from '../../utils/AppError.js';
import { paginateArray } from '../../utils/pagination.js';
import { escapeRegExp, slugify } from '../../utils/slugify.js';
import { recordActivity } from '../activity/activity.service.js';
import { Category } from './category.model.js';
import { liveProblems } from './product.schemas.js';
import { Product } from './product.model.js';
import { StockAlert } from './stockAlert.model.js';

/*
 * Orders arrive with the store's checkout (a later step). Until then nothing
 * has been sold, so "sold in 30 days" is 0 and any product may be deleted.
 * TODO(orders): count real orders in soldInDays(), ordersWith().
 */
const soldInDays = async () => new Map();
const ordersWith = async () => 0;

const notFound = () => AppError.notFound('PRODUCT_NOT_FOUND', 'Product not found');

export function stockSummary(sizes) {
  const total = sizes.reduce((sum, s) => sum + s.stock, 0);
  return {
    total,
    out: sizes.filter((s) => s.stock === 0).map((s) => s.size),
    low: sizes.filter((s) => s.stock > 0 && s.stock <= LOW_STOCK).map((s) => s.size),
    allOut: total === 0,
  };
}

const categoryLabels = async () =>
  new Map((await Category.find({}, 'label').lean()).map((c) => [c._id, c.label]));

function toProduct(doc) {
  const { _id, ...rest } = doc;
  return { id: String(_id), ...rest };
}

/** Waiting shoppers per size: [{ size, waiting, lastAt }]. */
async function waitingFor(productId) {
  const rows = await StockAlert.aggregate([
    { $match: { product: new mongoose.Types.ObjectId(productId), notifiedAt: null } },
    { $group: { _id: '$size', waiting: { $sum: 1 }, lastAt: { $max: '$createdAt' } } },
  ]);
  return rows.map((r) => ({ size: r._id, waiting: r.waiting, lastAt: r.lastAt }));
}

/**
 * The products list with its tabs. The whole filtered catalogue is read at
 * once: simple and fast for a boutique (thousands of products are fine);
 * move counting into MongoDB if it ever grows past that.
 */
export async function listProducts({ q, category, status, stock, page, pageSize }) {
  const filter = {};
  if (category) filter.category = category;
  if (q) {
    const pattern = new RegExp(escapeRegExp(q), 'i');
    filter.$or = [{ name: pattern }, { slug: pattern }];
  }
  const [docs, labels, sold, total] = await Promise.all([
    Product.find(mongoose.trusted(filter))
      .select('name slug category images price mrp status sizes updatedAt')
      .sort({ updatedAt: -1 })
      .lean(),
    categoryLabels(),
    soldInDays(30),
    Product.estimatedDocumentCount(),
  ]);

  const rows = docs.map((p) => ({
    id: String(p._id),
    slug: p.slug,
    name: p.name,
    category: p.category,
    categoryLabel: labels.get(p.category) ?? null,
    image: p.images[0]?.url ?? null,
    price: p.price,
    mrp: p.mrp,
    status: p.status,
    sizes: p.sizes,
    stock: stockSummary(p.sizes),
    sold30: sold.get(String(p._id)) ?? 0,
    updatedAt: p.updatedAt,
  }));

  // Tab counts ignore the status filter itself.
  const counts = { all: rows.length, active: 0, draft: 0, hidden: 0 };
  for (const r of rows) counts[r.status] += 1;

  const shown = rows.filter(
    (r) =>
      (!status || r.status === status) &&
      (!stock || (stock === 'low' ? r.stock.low.length > 0 : r.stock.out.length > 0)),
  );
  return { ...paginateArray(shown, { page, pageSize }), counts, total };
}

export async function getProduct(id) {
  const doc = await Product.findById(id).lean();
  if (!doc) throw notFound();
  const [orderCount, waiting] = await Promise.all([ordersWith(id), waitingFor(id)]);
  return { ...toProduct(doc), orderCount, waiting };
}

async function checkSave(body, id) {
  if (!(await Category.exists({ _id: body.category }))) {
    throw AppError.unprocessable('CATEGORY_REMOVED', 'This category no longer exists', {
      field: 'category',
    });
  }
  const slug = slugify(body.slug || body.name);
  if (!slug)
    throw AppError.unprocessable('SLUG_FORMAT', 'The web address is empty', { field: 'slug' });
  const taken = await Product.findOne({ slug }, '_id').lean();
  if (taken && String(taken._id) !== id) throw addressTaken();
  return slug;
}

const addressTaken = () =>
  AppError.conflict('PRODUCT_ADDRESS_TAKEN', 'Another product has this web address', {
    field: 'slug',
  });

const removedImages = (before, after) => {
  const kept = new Set(after.map((i) => i.publicId));
  return before.filter((i) => !kept.has(i.publicId));
};

const log = (req, action, product, data) =>
  recordActivity(req, { action, target: { kind: 'product', id: product._id }, data });

/**
 * Creates (id null) or updates a product. Also returns the sizes that were
 * sold out and now have stock while shoppers wait: [{ size, waiting }].
 */
export async function saveProduct(req, id, body) {
  const slug = await checkSave(body, id);
  const data = { ...body, slug };

  let before = null;
  let saved;
  try {
    if (id) {
      before = await Product.findById(id).lean();
      if (!before) throw notFound();
      saved = await Product.findByIdAndUpdate(id, data, {
        returnDocument: 'after',
        runValidators: true,
      }).lean();
    } else {
      saved = (await Product.create(data)).toObject();
    }
  } catch (err) {
    if (err?.code === 11000) throw addressTaken();
    throw err;
  }

  let restocked = [];
  if (before) {
    const cameBack = new Set(
      saved.sizes
        .filter(
          (s) => s.stock > 0 && (before.sizes.find((b) => b.size === s.size)?.stock ?? 0) === 0,
        )
        .map((s) => s.size),
    );
    if (cameBack.size) {
      restocked = (await waitingFor(id)).filter((w) => cameBack.has(w.size));
    }
  }

  await log(req, before ? 'product.updated' : 'product.created', saved, { name: saved.name });
  if (before) await releaseMedia(removedImages(before.images, saved.images));
  return { product: toProduct(saved), restocked };
}

export async function setStatus(req, id, status) {
  const product = await Product.findById(id);
  if (!product) throw notFound();
  if (status === 'active') {
    const problems = liveProblems(product);
    if (problems.length) {
      const [field, code] = problems[0];
      throw AppError.unprocessable(code, 'The product is not ready to go live', { field });
    }
  }
  const from = product.status;
  product.status = status;
  await product.save();
  await log(req, 'product.status_changed', product, { from, to: status });
  return toProduct(product.toObject());
}

/** A draft copy with no stock: for a new colour or a similar piece. Photos are shared. */
export async function duplicateProduct(req, id) {
  const source = await Product.findById(id).lean();
  if (!source) throw notFound();
  const base = `${source.slug}-copy`.slice(0, 74);
  let slug = base;
  for (let n = 2; await Product.exists({ slug }); n += 1) slug = `${base}-${n}`;

  const { _id, createdAt: _c, updatedAt: _u, ...rest } = source;
  const copy = await Product.create({
    ...rest,
    name: `${source.name} (copy)`.slice(0, 120),
    slug,
    status: 'draft',
    sizes: source.sizes.map((s) => ({ ...s, stock: 0 })),
  });
  await log(req, 'product.duplicated', copy, { from: String(_id) });
  return toProduct(copy.toObject());
}

/** Only products never ordered can be deleted; others are hidden instead. */
export async function deleteProduct(req, id) {
  const product = await Product.findById(id).lean();
  if (!product) throw notFound();
  if ((await ordersWith(id)) > 0) {
    throw AppError.conflict('PRODUCT_IN_ORDERS', 'This product is in orders: hide it instead');
  }
  await Product.deleteOne({ _id: id });
  await StockAlert.deleteMany({ product: id });
  await log(req, 'product.deleted', product, { name: product.name });
  await releaseMedia(product.images);
  return { id };
}

/** Every live product, lightly: for pickers (banner links, reel tags). */
export async function productOptions() {
  const [docs, labels] = await Promise.all([
    Product.find({ status: 'active' }, 'name slug category images price').sort({ name: 1 }).lean(),
    categoryLabels(),
  ]);
  return docs.map((p) => ({
    id: String(p._id),
    slug: p.slug,
    name: p.name,
    category: labels.get(p.category) ?? null,
    image: p.images[0]?.url ?? null,
    price: p.price,
  }));
}
