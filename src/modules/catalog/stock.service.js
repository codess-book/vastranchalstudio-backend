import mongoose from 'mongoose';
import { LOW_STOCK } from '../../config/catalog.js';
import { AppError } from '../../utils/AppError.js';
import { paginateArray } from '../../utils/pagination.js';
import { recordActivity } from '../activity/activity.service.js';
import { unitsSold } from '../orders/orderStats.js';
import { AdminUser } from '../admin/adminUser.model.js';
import { Product } from './product.model.js';
import { StockAlert } from './stockAlert.model.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { sendEmail } from '../../services/email/index.js';
import { escape, layout } from '../../services/email/layout.js';
import { getSettings } from '../settings/settings.service.js';

const SALES_DAYS = 30;
const ROLE_NAMES = { super_admin: 'Owner', manager: 'Manager', staff: 'Staff' };
const key = (productId, size) => `${productId}|${size}`;

/** Open "notify me" requests grouped by product and size. */
async function openRequests() {
  const rows = await StockAlert.aggregate([
    { $match: { notifiedAt: null } },
    {
      $group: {
        _id: { product: '$product', size: '$size' },
        waiting: { $sum: 1 },
        lastAt: { $max: '$createdAt' },
      },
    },
  ]);
  return new Map(
    rows.map((r) => [key(r._id.product, r._id.size), { waiting: r.waiting, lastAt: r.lastAt }]),
  );
}

/** Restocking: shoppers waiting for sold-out sizes, sizes running low, sizes sold out. */
export async function listStock({ tab, page, pageSize }) {
  const [products, open, sold] = await Promise.all([
    Product.find({}, 'name images status sizes').lean(),
    openRequests(),
    unitsSold(SALES_DAYS, { bySize: true }),
  ]);
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const row = (p, size, extra = {}) => ({
    productId: String(p._id),
    name: p.name,
    image: p.images[0]?.url ?? null,
    live: p.status === 'active',
    size,
    stock: p.sizes.find((s) => s.size === size)?.stock ?? 0,
    sold30: sold.get(key(p._id, size)) ?? 0,
    ...extra,
  });

  const waiting = [...open.entries()]
    .map(([k, { waiting: count, lastAt }]) => {
      const [productId, size] = k.split('|');
      const p = byId.get(productId);
      return p && row(p, size, { waiting: count, lastAt });
    })
    .filter(Boolean)
    // Back in stock first (ready to tell them), then the most wanted.
    .sort((a, b) => (b.stock > 0) - (a.stock > 0) || b.waiting - a.waiting);

  const sizes = products
    .filter((p) => p.status === 'active')
    .flatMap((p) =>
      p.sizes.map((s) => row(p, s.size, { waiting: open.get(key(p._id, s.size))?.waiting ?? 0 })),
    );
  const low = sizes
    .filter((r) => r.stock > 0 && r.stock <= LOW_STOCK)
    .sort((a, b) => b.sold30 - a.sold30 || a.stock - b.stock);
  const out = sizes
    .filter((r) => r.stock === 0)
    .sort((a, b) => b.waiting - a.waiting || b.sold30 - a.sold30);

  const lists = { waiting, low, out };
  return {
    ...paginateArray(lists[tab], { page, pageSize }),
    tab,
    counts: { waiting: waiting.length, low: low.length, out: out.length },
    shoppersWaiting: waiting.reduce((n, r) => n + r.waiting, 0),
    recent: await recentlyTold(byId),
    lowStock: LOW_STOCK,
    salesDays: SALES_DAYS,
  };
}

/** The last few "it's back" messages of the past 30 days. */
async function recentlyTold(byId) {
  const since = new Date(Date.now() - 30 * 86_400_000);
  const rows = await StockAlert.aggregate([
    { $match: { notifiedAt: { $gte: since } } },
    {
      $group: {
        _id: { product: '$product', size: '$size', notifiedAt: '$notifiedAt' },
        waiting: { $sum: 1 },
        notifiedBy: { $first: '$notifiedBy' },
      },
    },
    { $sort: { '_id.notifiedAt': -1 } },
    { $limit: 8 },
  ]);
  const people = new Map(
    (
      await AdminUser.find(
        { _id: mongoose.trusted({ $in: rows.map((r) => r.notifiedBy).filter(Boolean) }) },
        'name role',
      ).lean()
    ).map((a) => [String(a._id), `${a.name.split(' ')[0]} (${ROLE_NAMES[a.role]})`]),
  );
  return rows
    .filter((r) => byId.has(String(r._id.product)))
    .map((r) => ({
      productId: String(r._id.product),
      size: r._id.size,
      name: byId.get(String(r._id.product)).name,
      waiting: r.waiting,
      notifiedAt: r._id.notifiedAt,
      notifiedBy: people.get(String(r.notifiedBy)) ?? 'Team',
    }));
}

/** Sets one size's stock. Returns how many shoppers wait for it, if it just came back. */
export async function setSizeStock(req, productId, { size, stock }) {
  const before = await Product.findOneAndUpdate(
    { _id: productId, 'sizes.size': size },
    { $set: { 'sizes.$.stock': stock } },
    { returnDocument: 'before' },
  ).lean();
  if (!before) throw AppError.notFound('SIZE_NOT_FOUND', 'This size is not on the product');

  const was = before.sizes.find((s) => s.size === size).stock;
  await recordActivity(req, {
    action: 'product.stock_changed',
    target: { kind: 'product', id: before._id },
    data: { size, from: was, to: stock },
  });
  if (was > 0 || stock === 0) return { waiting: 0 };
  return {
    waiting: await StockAlert.countDocuments({ product: productId, size, notifiedAt: null }),
  };
}

/** "Back in stock" email, English with a Hindi part. */
function backInStockEmail({ to, product, size, link, store }) {
  return sendEmail({
    to,
    subject: `Back in stock: ${product.name} (${size}) — ${store}`,
    text: [
      'Good news!',
      '',
      `${product.name} in size ${size} is back in stock at ${store}. Restocks sell fast, so grab yours soon:`,
      link,
      '',
      '— हिंदी में —',
      `ख़ुशख़बरी! ${product.name} साइज़ ${size} फिर से स्टॉक में है। जल्दी ख़रीदें: ${link}`,
    ].join('\n'),
    html: layout({
      heading: 'Back in stock!',
      paragraphs: [
        `<strong>${escape(product.name)}</strong> in size <strong>${escape(size)}</strong> is back. Restocks sell fast, so grab yours soon.`,
      ],
      button: { href: link, label: 'Shop it now' },
      after: ['You asked us to tell you. This is the only email about it.'],
      hindi: [`ख़ुशख़बरी! ${escape(product.name)} साइज़ ${escape(size)} फिर से स्टॉक में है।`],
      footer: `${escape(store)} · you asked to be told when this size is back.`,
    }),
  });
}

/**
 * Tells everyone waiting for a size that it's back. Those who left an email
 * get one now, by itself. Sending WhatsApp messages automatically needs the
 * WhatsApp Business API (a paid third-party with approved templates), so for
 * WhatsApp the answer carries one ready-made chat link per shopper: the team
 * taps each and presses Send. Everyone is marked as told.
 */
export async function notifyWaiting(req, { productId, size }) {
  const open = { product: productId, size, notifiedAt: null };
  const count = await StockAlert.countDocuments(open);
  if (count === 0) throw AppError.notFound('NO_ONE_WAITING', 'Nobody is waiting for this size');

  const product = await Product.findById(productId, 'name slug sizes').lean();
  const stock = product?.sizes.find((s) => s.size === size)?.stock ?? 0;
  if (stock === 0) {
    throw AppError.conflict('STOCK_NEEDED_FIRST', 'Add stock before telling shoppers');
  }

  const people = await StockAlert.find(open, 'phone email').lean();
  const now = new Date();
  await StockAlert.updateMany(
    { _id: mongoose.trusted({ $in: people.map((p) => p._id) }) },
    { notifiedAt: now, notifiedBy: new mongoose.Types.ObjectId(req.admin.id) },
  );
  await recordActivity(req, {
    action: 'stock.shoppers_notified',
    target: { kind: 'product', id: product._id },
    data: { size, count: people.length },
  });

  const { store } = await getSettings();
  const link = `${env.clientUrl}/products/${product.slug}`;
  const message = `Good news! ${product.name} in size ${size} is back in stock at ${store.name}. Shop it before it sells out again: ${link}`;
  const withEmail = people.filter((p) => p.email);
  Promise.allSettled(
    withEmail.map((p) => backInStockEmail({ to: p.email, product, size, link, store: store.name })),
  ).then((results) => {
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed)
      logger.error({ failed, product: product.slug, size }, 'Some back-in-stock emails failed');
  });
  return {
    notified: people.length,
    emailed: withEmail.length,
    whatsapp: people
      .filter((p) => p.phone)
      .map((p) => ({
        phone: p.phone,
        link: `https://wa.me/91${p.phone}?text=${encodeURIComponent(message)}`,
      })),
  };
}
