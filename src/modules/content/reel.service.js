import mongoose from 'mongoose';
import { MAX_REELS, VIDEO_RULES } from '../../config/content.js';
import { releaseMedia } from '../../services/media/index.js';
import { AppError } from '../../utils/AppError.js';
import { withTransaction } from '../../utils/transaction.js';
import { recordActivity } from '../activity/activity.service.js';
import { Product } from '../catalog/product.model.js';
import { Reel } from './reel.model.js';

const notFound = () => AppError.notFound('REEL_NOT_FOUND', 'Reel not found');

/** Tagged products by id, with what the reel screens show of them. */
async function productsById(ids) {
  if (!ids.length) return new Map();
  const docs = await Product.find(
    { _id: mongoose.trusted({ $in: ids }) },
    'name slug images price status',
  ).lean();
  return new Map(docs.map((p) => [String(p._id), p]));
}

/** A reel as the admin uses it; deleted or hidden products are flagged, never dropped. */
function toReel(doc, products) {
  const productIds = doc.products.map(String);
  return {
    id: String(doc._id),
    video: doc.video,
    poster: doc.poster,
    caption: doc.caption,
    instagramUrl: doc.instagramUrl,
    visible: doc.visible,
    productIds,
    products: productIds.map((id) => {
      const p = products.get(id);
      if (!p) return { id, missing: true, name: 'Deleted product' };
      return {
        id,
        slug: p.slug,
        name: p.name,
        image: p.images[0]?.url ?? null,
        price: p.price,
        hidden: p.status !== 'active',
      };
    }),
    updatedAt: doc.updatedAt,
  };
}

export async function listReels() {
  const docs = await Reel.find().sort({ position: 1 }).lean();
  const products = await productsById([...new Set(docs.flatMap((d) => d.products.map(String)))]);
  return docs.map((doc) => toReel(doc, products));
}

async function getReel(id) {
  const doc = await Reel.findById(id).lean();
  if (!doc) throw notFound();
  return toReel(doc, await productsById(doc.products.map(String)));
}

/** Length and file size come from Cloudinary; checked here so the message can say the limit. */
async function checkReel(body) {
  if (body.video.duration > VIDEO_RULES.maxSeconds) {
    throw AppError.unprocessable('VIDEO_TOO_LONG', 'The video is too long', {
      field: 'video',
      params: { max: VIDEO_RULES.maxSeconds },
    });
  }
  if (body.video.size > VIDEO_RULES.maxBytes) {
    throw AppError.unprocessable('VIDEO_TOO_BIG', 'The video file is too big', {
      field: 'video',
      params: { max: VIDEO_RULES.maxBytes / 1024 / 1024 },
    });
  }
  const found = await Product.countDocuments({ _id: mongoose.trusted({ $in: body.productIds }) });
  if (found !== body.productIds.length) {
    throw AppError.unprocessable('REEL_TAG_DELETED', 'A tagged product was deleted', {
      field: 'productIds',
    });
  }
}

const fields = ({ productIds, ...rest }) => ({ ...rest, products: productIds });

const log = (req, action, id, data) =>
  recordActivity(req, { action, target: { kind: 'reel', id }, data });

/** The files a reel uses on Cloudinary. */
const filesOf = (reel) => [
  { publicId: reel.video?.publicId, kind: 'video' },
  { publicId: reel.poster?.publicId },
];

export async function createReel(req, body) {
  if ((await Reel.countDocuments()) >= MAX_REELS) {
    throw AppError.conflict('REELS_FULL', 'There are already twelve reels', {
      params: { max: MAX_REELS },
    });
  }
  await checkReel(body);
  const last = await Reel.findOne().sort({ position: -1 }).lean();
  const reel = await Reel.create({ ...fields(body), position: (last?.position ?? 0) + 1 });
  await log(req, 'reel.created', reel._id, { caption: body.caption });
  return getReel(reel._id);
}

export async function updateReel(req, id, body) {
  const before = await Reel.findById(id).lean();
  if (!before) throw notFound();
  await checkReel(body);
  await Reel.updateOne({ _id: id }, fields(body), { runValidators: true });
  await log(req, 'reel.updated', before._id, { caption: body.caption });
  const after = await getReel(id);
  const kept = new Set(filesOf(after).map((f) => f.publicId));
  await releaseMedia(filesOf(before).filter((f) => !kept.has(f.publicId)));
  return after;
}

/** One place earlier (-1) or later (1) in the row. */
export async function moveReel(req, id, by) {
  const current = await Reel.findById(id).lean();
  if (!current) throw notFound();
  const neighbour = await Reel.findOne({
    position: mongoose.trusted(by < 0 ? { $lt: current.position } : { $gt: current.position }),
  })
    .sort({ position: by < 0 ? -1 : 1 })
    .lean();
  if (neighbour) {
    await withTransaction(async (session) => {
      await Reel.updateOne({ _id: current._id }, { position: neighbour.position }, { session });
      await Reel.updateOne({ _id: neighbour._id }, { position: current.position }, { session });
    });
  }
  return listReels();
}

export async function deleteReel(req, id) {
  const reel = await Reel.findById(id).lean();
  if (!reel) throw notFound();
  await Reel.deleteOne({ _id: id });
  await log(req, 'reel.deleted', reel._id, { caption: reel.caption });
  await releaseMedia(filesOf(reel));
  return { id };
}
