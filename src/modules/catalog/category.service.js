import mongoose from 'mongoose';
import { CATEGORY_GROUPS, HOME_CATEGORY_LIMIT } from '../../config/catalog.js';
import { releaseMedia } from '../../services/media/index.js';
import { AppError } from '../../utils/AppError.js';
import { slugify } from '../../utils/slugify.js';
import { withTransaction } from '../../utils/transaction.js';
import { recordActivity } from '../activity/activity.service.js';
import { Category } from './category.model.js';
import { Product } from './product.model.js';

const notFound = () => AppError.notFound('CATEGORY_NOT_FOUND', 'Category not found');

/** { sarees: { all: 12, live: 9 } } */
async function productCounts() {
  const rows = await Product.aggregate([
    {
      $group: {
        _id: '$category',
        all: { $sum: 1 },
        live: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
      },
    },
  ]);
  return new Map(rows.map((r) => [r._id, { all: r.all, live: r.live }]));
}

function toCategory(doc, counts) {
  const { _id, labelKey: _key, createdAt: _c, updatedAt, ...rest } = doc;
  return { id: _id, ...rest, updatedAt, products: counts.get(_id) ?? { all: 0, live: 0 } };
}

const groupOrder = (c) => CATEGORY_GROUPS.indexOf(c.group);

/** Every category, in menu order (Ethnic first, then by position). */
export async function listCategories() {
  const [docs, counts] = await Promise.all([Category.find().lean(), productCounts()]);
  return docs
    .sort((a, b) => groupOrder(a) - groupOrder(b) || a.position - b.position)
    .map((doc) => toCategory(doc, counts));
}

export async function getCategory(id) {
  const doc = await Category.findById(id).lean();
  if (!doc) throw notFound();
  return toCategory(doc, await productCounts());
}

function nameTaken(label) {
  return AppError.conflict('CATEGORY_NAME_TAKEN', 'A category already has this name', {
    field: 'label',
    params: { name: label },
  });
}

/** The rules every save checks, beyond the shape of the input. */
async function checkRules(body, id) {
  const sameName = await Category.findOne({ labelKey: body.label.toLowerCase() }).lean();
  if (sameName && sameName._id !== id) throw nameTaken(body.label);

  if (body.onHome && body.visible) {
    const others = await Category.countDocuments({
      onHome: true,
      visible: true,
      ...(id && { _id: mongoose.trusted({ $ne: id }) }),
    });
    if (others >= HOME_CATEGORY_LIMIT) {
      throw AppError.conflict('CATEGORY_HOME_FULL', 'Home page already shows six categories', {
        field: 'onHome',
        params: { max: HOME_CATEGORY_LIMIT },
      });
    }
  }
  if (body.onHome && !body.cover) {
    throw AppError.unprocessable('CATEGORY_COVER_REQUIRED', 'A home page category needs a cover', {
      field: 'cover',
    });
  }
}

const fields = (body) => ({
  label: body.label,
  labelKey: body.label.toLowerCase(),
  group: body.group,
  sizeSet: body.sizeSet,
  description: body.description,
  cover: body.cover,
  visible: body.visible,
  // A hidden category can't be on the home page.
  onHome: body.onHome && body.visible,
  sizeChart: body.sizeChart,
});

const log = (req, action, id, data) =>
  recordActivity(req, { action, target: { kind: 'category', id }, data });

export async function createCategory(req, body) {
  const slug = slugify(body.id || body.label);
  if (!slug) {
    throw AppError.unprocessable('ADDRESS_REQUIRED', 'The web address is empty', { field: 'id' });
  }
  if (await Category.exists({ _id: slug })) {
    throw AppError.conflict('CATEGORY_ADDRESS_TAKEN', 'This web address is taken', {
      field: 'id',
      params: { slug },
    });
  }
  await checkRules(body);

  // Last in its group, so the menu stays grouped.
  const last = await Category.findOne({ group: body.group }).sort({ position: -1 }).lean();
  try {
    await Category.create({ _id: slug, ...fields(body), position: (last?.position ?? 0) + 1 });
  } catch (err) {
    if (err?.code === 11000) throw nameTaken(body.label);
    throw err;
  }
  await log(req, 'category.created', slug, { label: body.label });
  return getCategory(slug);
}

export async function updateCategory(req, id, body) {
  const existing = await Category.findById(id).lean();
  if (!existing) throw notFound();
  await checkRules(body, id);

  try {
    await Category.updateOne({ _id: id }, fields(body));
  } catch (err) {
    if (err?.code === 11000) throw nameTaken(body.label);
    throw err;
  }
  await log(req, 'category.updated', id, { label: body.label });
  if (existing.cover && existing.cover.publicId !== body.cover?.publicId) {
    await releaseMedia([existing.cover]);
  }
  return getCategory(id);
}

/** One place up (-1) or down (1) within its group. */
export async function moveCategory(req, id, by) {
  const current = await Category.findById(id);
  if (!current) throw notFound();
  const neighbour = await Category.findOne({
    group: current.group,
    position: mongoose.trusted(by < 0 ? { $lt: current.position } : { $gt: current.position }),
  }).sort({ position: by < 0 ? -1 : 1 });
  if (!neighbour) return listCategories();

  const [a, b] = [current.position, neighbour.position];
  await withTransaction(async (session) => {
    await Category.updateOne({ _id: current._id }, { position: b }, { session });
    await Category.updateOne({ _id: neighbour._id }, { position: a }, { session });
  });
  return listCategories();
}

/** Only an empty category can go: products must be moved to another first. */
export async function deleteCategory(req, id) {
  const existing = await Category.findById(id).lean();
  if (!existing) throw notFound();
  const count = await Product.countDocuments({ category: id });
  if (count > 0) {
    throw AppError.conflict('CATEGORY_HAS_PRODUCTS', 'Products still use this category', {
      params: { count },
    });
  }
  await Category.deleteOne({ _id: id });
  await log(req, 'category.deleted', id, { label: existing.label });
  if (existing.cover) await releaseMedia([existing.cover]);
  return { id };
}
