import mongoose from 'mongoose';
import { COUNTED_STATUSES } from '../../config/orders.js';
import { Order } from './order.model.js';

/**
 * Figures other sections read from orders (products, stock, coupons).
 * Only real sales count: not cancelled, not expired, not unpaid online ones.
 */

const DAY = 86_400_000;

/**
 * Pieces sold in the last `days` days: Map of productId → units, or with
 * bySize, "productId|size" → units.
 */
export async function unitsSold(days, { bySize = false } = {}) {
  const rows = await Order.aggregate([
    {
      $match: {
        status: { $in: COUNTED_STATUSES },
        createdAt: { $gte: new Date(Date.now() - days * DAY) },
      },
    },
    { $unwind: '$items' },
    {
      $group: {
        _id: bySize ? { product: '$items.product', size: '$items.size' } : '$items.product',
        units: { $sum: '$items.quantity' },
      },
    },
  ]);
  return new Map(
    rows.map((r) => [bySize ? `${r._id.product}|${r._id.size}` : String(r._id), r.units]),
  );
}

/** How many orders (of any status) include this product: such a product is never deleted. */
export function ordersWithProduct(productId) {
  return Order.countDocuments({ 'items.product': new mongoose.Types.ObjectId(String(productId)) });
}

/**
 * Use of each coupon code: Map of code → { used, sales, discount, lastUsedAt }.
 * holding: also count online orders still being paid (they hold a use, so
 * a limited code can't be oversold while someone is at the payment page).
 */
export async function couponUsage({ holding = false } = {}) {
  const statuses = holding ? [...COUNTED_STATUSES, 'pending_payment'] : COUNTED_STATUSES;
  const rows = await Order.aggregate([
    { $match: { 'coupon.code': { $type: 'string' }, status: { $in: statuses } } },
    {
      $group: {
        _id: '$coupon.code',
        used: { $sum: 1 },
        sales: { $sum: '$totals.total' },
        discount: { $sum: '$totals.couponDiscount' },
        lastUsedAt: { $max: '$createdAt' },
      },
    },
  ]);
  return new Map(
    rows.map((r) => [
      r._id,
      { used: r.used, sales: r.sales, discount: r.discount, lastUsedAt: r.lastUsedAt },
    ]),
  );
}
