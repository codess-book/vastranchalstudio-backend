import mongoose from 'mongoose';
import { CATEGORY_GROUPS, LOW_STOCK } from '../../config/catalog.js';
import {
  COLLECTIONS,
  COLOR_HEX,
  NEW_WITHIN_DAYS,
  PRICE_RANGES,
  RELATED_LIMIT,
  SALE_MIN_DISCOUNT,
  SEARCH_SYNONYMS,
  SUGGEST_LIMIT,
} from '../../config/store.js';
import { AppError } from '../../utils/AppError.js';
import { Category } from '../catalog/category.model.js';
import { Product } from '../catalog/product.model.js';
import { Review } from '../catalog/review.model.js';
import { tellTeam } from '../catalog/reviews.service.js';
import { StockAlert } from '../catalog/stockAlert.model.js';
import { getSettings } from '../settings/settings.service.js';

/*
 * The catalogue as the shop website sees it: only live products in visible
 * categories. A boutique has hundreds of products, so each request reads the
 * live catalogue once and filters and sorts it in memory; move this into
 * MongoDB queries (or Atlas Search) if it ever grows to many thousands.
 */

const productNotFound = () => AppError.notFound('PRODUCT_NOT_FOUND', 'Product not found');

const discountOf = (p) => (p.mrp > p.price ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0);
const isNew = (p, now = Date.now()) =>
  now - new Date(p.createdAt).getTime() < NEW_WITHIN_DAYS * 86_400_000;
const inStockSizes = (p) => p.sizes.filter((s) => s.stock > 0).map((s) => s.size);
const groupSlug = (group) => group.toLowerCase();

/** Visible categories in menu order (Ethnic first, then by position). */
async function visibleCategories() {
  const docs = await Category.find({ visible: true }, 'label group description position').lean();
  return docs.sort(
    (a, b) =>
      CATEGORY_GROUPS.indexOf(a.group) - CATEGORY_GROUPS.indexOf(b.group) ||
      a.position - b.position,
  );
}

/** GET /store/categories: the menu, the moving names and "Shop by category". */
export async function storeCategories() {
  const docs = await Category.find({ visible: true }, 'label group position onHome cover').lean();
  return docs
    .sort(
      (a, b) =>
        CATEGORY_GROUPS.indexOf(a.group) - CATEGORY_GROUPS.indexOf(b.group) ||
        a.position - b.position,
    )
    .map((c) => ({
      slug: c._id,
      label: c.label,
      group: groupSlug(c.group),
      onHome: c.onHome,
      image: c.cover?.url ?? null,
    }));
}

/** Every live product, with its category attached. */
async function liveCatalog() {
  const categories = await visibleCategories();
  const byId = new Map(categories.map((c) => [c._id, c]));
  const docs = await Product.find({
    status: 'active',
    category: mongoose.trusted({ $in: [...byId.keys()] }),
  }).lean();
  const products = docs.map((p) => ({ ...p, cat: byId.get(p.category) }));
  return { categories, products };
}

/** A product card: what listings, search and "you may also like" show. */
export function toCard(p, now = Date.now()) {
  const available = inStockSizes(p);
  return {
    slug: p.slug,
    name: p.name,
    category: p.category,
    categoryLabel: p.cat.label,
    group: groupSlug(p.cat.group),
    images: p.images.slice(0, 2).map((image) => image.url),
    price: p.price,
    mrp: p.mrp,
    colors: p.colors.map((name) => ({ name, hex: COLOR_HEX[name] })),
    sizes: p.sizes.map((s) => s.size),
    soldOut: available.length === 0,
    badge: p.badge || null,
    bestseller: p.bestseller,
    rating: p.rating?.average ?? 0,
    reviewCount: p.rating?.count ?? 0,
    createdAt: p.createdAt,
    isNew: isNew(p, now),
  };
}

/* ---------- Collections ---------- */

function inCollection(slug, p, now) {
  switch (slug) {
    case 'all':
      return true;
    case 'ethnic':
    case 'western':
      return groupSlug(p.cat.group) === slug;
    case 'new-arrivals':
      return isNew(p, now);
    case 'bestsellers':
      return p.bestseller;
    case 'sale':
      return discountOf(p) >= SALE_MIN_DISCOUNT;
    default:
      return p.category === slug;
  }
}

const byDate = (a, b) => new Date(b.createdAt) - new Date(a.createdAt);
const SORTERS = {
  // Sold-out pieces go last; then bestsellers, then newest.
  recommended: (a, b) =>
    Number(inStockSizes(a).length === 0) - Number(inStockSizes(b).length === 0) ||
    Number(b.bestseller) - Number(a.bestseller) ||
    byDate(a, b),
  newest: byDate,
  'price-asc': (a, b) => a.price - b.price,
  'price-desc': (a, b) => b.price - a.price,
  discount: (a, b) => discountOf(b) - discountOf(a),
  // Best rated first; among equals the one with more reviews, then the usual order.
  rating: (a, b) =>
    (b.rating?.average ?? 0) - (a.rating?.average ?? 0) ||
    (b.rating?.count ?? 0) - (a.rating?.count ?? 0) ||
    SORTERS.recommended(a, b),
};

function matches(p, filters) {
  if (filters.size.length && !inStockSizes(p).some((size) => filters.size.includes(size))) {
    return false;
  }
  if (filters.color.length && !p.colors.some((c) => filters.color.includes(c))) return false;
  if (filters.price) {
    const [min, max] = PRICE_RANGES[filters.price];
    if (p.price < min || p.price > max) return false;
  }
  if (filters.discount && discountOf(p) < Number(filters.discount)) return false;
  return true;
}

/** Filter choices with counts, for the whole collection (before filtering). */
function facetsOf(products) {
  const count = (values) =>
    values.reduce((map, value) => map.set(value, (map.get(value) ?? 0) + 1), new Map());
  const sizes = count(products.flatMap(inStockSizes));
  const colors = count(products.flatMap((p) => p.colors));
  return {
    sizes: [...sizes].map(([value, total]) => ({ value, count: total })),
    colors: [...colors]
      .map(([name, total]) => ({ name, hex: COLOR_HEX[name], count: total }))
      .sort((a, b) => b.count - a.count),
  };
}

function page(list, { page: current, limit }) {
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const start = (current - 1) * limit;
  return {
    slice: list.slice(start, start + limit),
    meta: { page: current, limit, total, totalPages },
  };
}

function describeCollection(slug, categories) {
  const preset = COLLECTIONS[slug];
  const category = categories.find((c) => c._id === slug);
  if (!preset && !category) return null;
  const group = category
    ? groupSlug(category.group)
    : ['ethnic', 'western'].includes(slug)
      ? slug
      : null;
  const related = categories
    .filter((c) => !group || groupSlug(c.group) === group)
    .map((c) => ({ slug: c._id, label: c.label }));
  if (preset) return { slug, ...preset, related };
  return {
    slug,
    title: category.label,
    eyebrow: `${category.group} wear`,
    group: groupSlug(category.group),
    description: category.description,
    related,
  };
}

/** GET /store/collections/:slug/products */
export async function collectionProducts(slug, query) {
  const { categories, products } = await liveCatalog();
  const collection = describeCollection(slug, categories);
  if (!collection) throw AppError.notFound('COLLECTION_NOT_FOUND', 'Collection not found');

  const now = Date.now();
  const base = products.filter((p) => inCollection(slug, p, now));
  const shown = base.filter((p) => matches(p, query)).sort(SORTERS[query.sort]);
  const { slice, meta } = page(shown, query);
  return {
    data: {
      collection,
      products: slice.map((p) => toCard(p, now)),
      facets: facetsOf(base),
    },
    meta,
  };
}

/* ---------- Search ---------- */

// Hindi letters can be typed in two ways (e.g. ज़ as one letter or ज + dot), so
// words are compared in one form.
const SYNONYMS = new Map(
  Object.entries(SEARCH_SYNONYMS).map(([from, to]) => [from.normalize('NFC'), to]),
);

const normalise = (word) => {
  const w = SYNONYMS.get(word) ?? word;
  return w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
};

const tokens = (value) =>
  String(value ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(normalise);

/** 0 = no match. Every word must appear; words in the name count more. */
function relevance(p, words) {
  const title = tokens(`${p.name} ${p.cat.label}`);
  const body = tokens(
    [p.colors.join(' '), p.description, p.specs.map((s) => s.value).join(' ')].join(' '),
  );
  let score = 0;
  for (const word of words) {
    const inTitle = title.some((t) => t.startsWith(word));
    if (!inTitle && !body.some((t) => t.startsWith(word))) return 0;
    score += inTitle ? 3 : 1;
  }
  return score;
}

function scored(products, q) {
  const words = tokens(q);
  if (!words.length) return [];
  return products
    .map((p) => ({ p, score: relevance(p, words) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || SORTERS.recommended(a.p, b.p));
}

/** GET /store/search */
export async function search(query) {
  const { products } = await liveCatalog();
  const now = Date.now();
  const ranked = scored(products, query.q).map((r) => r.p);
  const sorted = ranked.filter((p) => matches(p, query));
  if (query.sort !== 'recommended') sorted.sort(SORTERS[query.sort]);
  const { slice, meta } = page(sorted, query);
  return {
    data: {
      query: query.q,
      products: slice.map((p) => toCard(p, now)),
      facets: facetsOf(ranked),
    },
    meta,
  };
}

/** GET /store/search/suggest: live results while typing. */
export async function suggest(q) {
  const { products } = await liveCatalog();
  const now = Date.now();
  return scored(products, q)
    .slice(0, SUGGEST_LIMIT)
    .map((r) => toCard(r.p, now));
}

/* ---------- Product page ---------- */

async function liveProduct(slug) {
  const doc = await Product.findOne({ slug, status: 'active' }).lean();
  if (!doc) throw productNotFound();
  const cat = await Category.findOne({ _id: doc.category, visible: true }).lean();
  if (!cat) throw productNotFound();
  return { ...doc, cat };
}

const skuOf = (p) => `VS-${p.category.slice(0, 3).toUpperCase()}-${String(p._id).slice(-6)}`;

/** GET /store/products/:slug */
export async function productPage(slug) {
  const [p, settings, { products }] = await Promise.all([
    liveProduct(slug),
    getSettings(),
    liveCatalog(),
  ]);
  const now = Date.now();
  const related = products
    .filter((o) => o.slug !== slug && inStockSizes(o).length > 0)
    .sort(
      (a, b) =>
        Number(b.category === p.category) - Number(a.category === p.category) ||
        Number(b.cat.group === p.cat.group) - Number(a.cat.group === p.cat.group) ||
        SORTERS.recommended(a, b),
    )
    .slice(0, RELATED_LIMIT)
    .map((o) => toCard(o, now));

  const card = toCard(p, now);
  const chart = p.cat.sizeChart;
  return {
    product: {
      ...card,
      images: p.images.map((image) => image.url),
      description: p.description,
      specs: Object.fromEntries(p.specs.map((s) => [s.label, s.value])),
      sku: skuOf(p),
      sizeOptions: p.sizes.map((s) => ({
        value: s.size,
        available: s.stock > 0,
        low: s.stock > 0 && s.stock <= LOW_STOCK,
      })),
      sizeChart: chart && (chart.note || chart.tables.length) ? chart : null,
      shipsIn: `${settings.shipping.dispatchHours} hours`,
      model: null,
    },
    related,
  };
}

/* ---------- Reviews ---------- */

const EMPTY_BREAKDOWN = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };

/** GET /store/products/:slug/reviews: approved reviews only. */
export async function productReviews(slug, { page: current, limit, sort }) {
  const p = await liveProduct(slug);
  const reviews = await Review.find({ product: p._id, status: 'approved' })
    .select('rating title body name size createdAt')
    .lean();
  const breakdown = { ...EMPTY_BREAKDOWN };
  let sum = 0;
  for (const r of reviews) {
    breakdown[r.rating] += 1;
    sum += r.rating;
  }
  const order = {
    recent: byDate,
    helpful: byDate,
    highest: (a, b) => b.rating - a.rating || byDate(a, b),
    lowest: (a, b) => a.rating - b.rating || byDate(a, b),
  }[sort];
  const { slice, meta } = page(reviews.sort(order), { page: current, limit });
  return {
    data: {
      summary: {
        average: reviews.length ? Math.round((sum / reviews.length) * 10) / 10 : 0,
        count: reviews.length,
        breakdown,
      },
      reviews: slice.map(({ _id, ...r }) => ({ id: String(_id), ...r, helpful: 0 })),
    },
    meta,
  };
}

/** POST /store/products/:slug/reviews: held until the team approves it. */
export async function submitReview(slug, body) {
  const p = await liveProduct(slug);
  const review = await Review.create({ ...body, product: p._id });
  tellTeam(review, p);
  return { status: 'pending' };
}

/* ---------- Back-in-stock alerts ---------- */

/** POST /store/products/:slug/stock-alerts: one waiting request per phone and size. */
export async function subscribeStockAlert(slug, { size, phone, email }) {
  const p = await liveProduct(slug);
  const entry = p.sizes.find((s) => s.size === size);
  if (!entry) {
    throw AppError.unprocessable('SIZE_UNKNOWN', 'This product has no such size', {
      field: 'size',
    });
  }
  if (entry.stock > 0) {
    throw AppError.conflict('SIZE_IN_STOCK', 'This size is in stock', { field: 'size' });
  }
  await StockAlert.updateOne(
    { product: p._id, size, phone, notifiedAt: null },
    {
      $setOnInsert: { product: p._id, size, phone, notifiedAt: null },
      // Asking again with an email adds it to the same request.
      ...(email && { $set: { email } }),
    },
    { upsert: true },
  );
  return { subscribed: true };
}

/** The newest pieces in stock, for "New arrivals" on the home page. */
export async function newestCards(limit = RELATED_LIMIT) {
  const { products } = await liveCatalog();
  const now = Date.now();
  return products
    .filter((p) => inStockSizes(p).length > 0)
    .sort(byDate)
    .slice(0, limit)
    .map((p) => toCard(p, now));
}

/* ---------- Wishlist ---------- */

/** Live products matching filter, each with its visible category as `cat`. */
async function liveByFilter(filter) {
  const docs = await Product.find({ status: 'active', ...filter }).lean();
  const cats = await Category.find({
    _id: mongoose.trusted({ $in: [...new Set(docs.map((p) => p.category))] }),
    visible: true,
  }).lean();
  const byId = new Map(cats.map((c) => [c._id, c]));
  return docs.filter((p) => byId.has(p.category)).map((p) => ({ ...p, cat: byId.get(p.category) }));
}

/** slug -> product id for the live products among these slugs. */
export async function liveIdsBySlug(slugs) {
  const products = await liveByFilter({ slug: mongoose.trusted({ $in: slugs }) });
  return new Map(products.map((p) => [p.slug, p._id]));
}

/**
 * Cards for these product ids, in the same order. Products taken off the
 * shop (draft, archived, hidden category) are left out but not forgotten:
 * they come back if the product goes live again.
 */
export async function cardsByIds(ids) {
  const products = await liveByFilter({ _id: mongoose.trusted({ $in: ids }) });
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const now = Date.now();
  return ids
    .map((id) => byId.get(String(id)))
    .filter(Boolean)
    .map((p) => toCard(p, now));
}
