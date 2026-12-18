import mongoose from 'mongoose';
import { logger } from '../../config/logger.js';
import { PERMISSIONS } from '../../config/permissions.js';
import { AppError } from '../../utils/AppError.js';
import { paginate } from '../../utils/pagination.js';
import { recordActivity } from '../activity/activity.service.js';
import { Notification } from '../notifications/notification.model.js';
import { Product } from './product.model.js';
import { Review } from './review.model.js';

/**
 * The team's side of reviews: every new review waits as "pending"; the team
 * approves it (it shows on the product page and counts in the stars) or
 * rejects it (spam, abuse, someone else's product). The product keeps its
 * average and count, worked out again whenever a review changes, so lists
 * and sorting never have to read every review.
 */
const notFound = () => AppError.notFound('REVIEW_NOT_FOUND', 'Review not found');

/** The product's stars from its approved reviews, saved on the product. */
export async function refreshRating(productId) {
  const [row] = await Review.aggregate([
    { $match: { product: new mongoose.Types.ObjectId(String(productId)), status: 'approved' } },
    { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]);
  const rating = row
    ? { average: Math.round(row.average * 10) / 10, count: row.count }
    : { average: 0, count: 0 };
  await Product.updateOne({ _id: productId }, { $set: { rating } });
  return rating;
}

/** A shopper just wrote one: the people who manage products hear about it. */
export function tellTeam(review, product) {
  return Notification.create({
    type: 'review_pending',
    permission: PERMISSIONS.PRODUCTS,
    product: { id: product._id, name: product.name, size: null, stock: review.rating },
    data: { customer: review.name },
  }).catch((err) => logger.error({ err }, 'Could not ring the bell for a review'));
}

const view = (r, products) => ({
  id: String(r._id),
  rating: r.rating,
  title: r.title,
  body: r.body,
  name: r.name,
  size: r.size,
  status: r.status,
  createdAt: r.createdAt,
  product: products.get(String(r.product)) ?? {
    id: String(r.product),
    name: '',
    slug: '',
    image: null,
  },
});

/** GET /admin/reviews?status=&page= → { items, counts, pagination } (pending: oldest first). */
export async function listReviews({ status = 'pending', page = 1 }) {
  const filter = status ? { status } : {};
  const [result, grouped] = await Promise.all([
    paginate(Review, filter, {
      page,
      pageSize: 25,
      sort: { createdAt: status === 'pending' ? 1 : -1 },
    }),
    Review.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  const ids = [...new Set(result.items.map((r) => String(r.product)))];
  const docs = await Product.find(
    { _id: mongoose.trusted({ $in: ids }) },
    { name: 1, slug: 1, images: { $slice: 1 } },
  ).lean();
  const products = new Map(
    docs.map((p) => [
      String(p._id),
      { id: String(p._id), name: p.name, slug: p.slug, image: p.images[0]?.url ?? null },
    ]),
  );
  const by = new Map(grouped.map((g) => [g._id, g.n]));
  const counts = {
    pending: by.get('pending') ?? 0,
    approved: by.get('approved') ?? 0,
    rejected: by.get('rejected') ?? 0,
    all: grouped.reduce((n, g) => n + g.n, 0),
  };
  return {
    items: result.items.map((r) => view(r, products)),
    counts,
    pagination: result.pagination,
  };
}

/** PUT /admin/reviews/:id { status: approved | rejected | pending } */
export async function setReviewStatus(req, id, { status }) {
  if (!mongoose.isValidObjectId(id)) throw notFound();
  const review = await Review.findByIdAndUpdate(id, { $set: { status } }, { new: true }).lean();
  if (!review) throw notFound();
  await refreshRating(review.product);
  await recordActivity(req, {
    action: `review.${status}`,
    target: { kind: 'review', id: review._id },
    data: { product: String(review.product), rating: review.rating },
  });
  const product = await Product.findById(review.product, {
    name: 1,
    slug: 1,
    images: { $slice: 1 },
  }).lean();
  return view(
    review,
    new Map(
      product
        ? [
            [
              String(product._id),
              {
                id: String(product._id),
                name: product.name,
                slug: product.slug,
                image: product.images[0]?.url ?? null,
              },
            ],
          ]
        : [],
    ),
  );
}
