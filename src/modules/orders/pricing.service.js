import mongoose from 'mongoose';
import {
  COD_NEEDS_CONFIRMED_EMAIL,
  COUNTED_STATUSES,
  gstRateFor,
  MAX_LINE_QUANTITY,
} from '../../config/orders.js';
import { Category } from '../catalog/category.model.js';
import { Product } from '../catalog/product.model.js';
import { couponState } from '../coupons/coupon.service.js';
import { Coupon } from '../coupons/coupon.model.js';
import { getSettings } from '../settings/settings.service.js';
import { Order } from './order.model.js';

/**
 * Prices a bag the way the order will be charged. The browser sends only
 * what was chosen (product, size, colour, quantity, coupon code); every
 * price, discount, delivery charge and rule comes from the database here.
 * Used to show the checkout (quote) and again, inside the order's
 * transaction, to place it.
 */

/** Orders that hold a coupon use or count as a past order. */
const HOLDING = () => mongoose.trusted({ $in: [...COUNTED_STATUSES, 'pending_payment'] });

/** Same product, size and colour twice in the bag → one line. */
function mergeLines(items) {
  const byKey = new Map();
  for (const item of items) {
    const key = `${item.slug}|${item.size}|${item.color ?? ''}`;
    const seen = byKey.get(key);
    if (seen) seen.quantity = Math.min(seen.quantity + item.quantity, MAX_LINE_QUANTITY);
    else byKey.set(key, { ...item, color: item.color ?? null });
  }
  return [...byKey.values()];
}

/**
 * Each line priced from the live product, with a problem if it can't be
 * sold as asked:
 *   unavailable   product taken off the store, or that size/colour gone
 *   out_of_stock  none left in that size
 *   short         fewer left than asked (available says how many)
 */
async function priceLines(items, session) {
  const lines = mergeLines(items);
  const slugs = [...new Set(lines.map((l) => l.slug))];
  const [products, categories] = await Promise.all([
    Product.find(
      { slug: mongoose.trusted({ $in: slugs }) },
      'name slug category status images price mrp sizes colors',
    )
      .session(session ?? null)
      .lean(),
    Category.find({}, 'label').lean(),
  ]);
  const bySlug = new Map(products.map((p) => [p.slug, p]));
  const labels = new Map(categories.map((c) => [c._id, c.label]));

  return lines.map((line) => {
    const p = bySlug.get(line.slug);
    const size = p?.sizes.find((s) => s.size === line.size);
    const colorOk = !line.color || !p?.colors.length || p.colors.includes(line.color);
    const base = {
      slug: line.slug,
      size: line.size,
      color: line.color,
      quantity: line.quantity,
    };
    if (!p || p.status !== 'active' || !size || !colorOk) {
      return { ...base, name: p?.name ?? null, problem: 'unavailable', available: 0 };
    }
    const priced = {
      ...base,
      product: p._id,
      name: p.name,
      category: labels.get(p.category) ?? p.category,
      image: p.images[0]?.url ?? null,
      price: p.price,
      mrp: Math.max(p.mrp, p.price),
      gstRate: gstRateFor(p.price),
      available: size.stock,
    };
    if (size.stock === 0) return { ...priced, problem: 'out_of_stock' };
    if (size.stock < line.quantity) return { ...priced, problem: 'short' };
    return { ...priced, problem: null };
  });
}

/** Rupees off this coupon gives on `subtotal` (delivery handled separately). */
export function couponDiscount(coupon, subtotal) {
  if (coupon.type === 'percent') {
    const off = Math.round((subtotal * coupon.value) / 100);
    return Math.min(off, coupon.maxDiscount ?? off, subtotal);
  }
  if (coupon.type === 'flat') return Math.min(coupon.value, subtotal);
  return 0;
}

/**
 * Whether the typed code works for this shopper and bag:
 * { coupon } or { problem: { code, params } }. All of a coupon's rules,
 * including the ones the bag can't check (uses so far, first order, once
 * per shopper).
 */
async function checkCoupon(code, subtotal, customerId, session) {
  const coupon = await Coupon.findOne({ code: code.trim().toUpperCase() })
    .session(session ?? null)
    .lean();
  if (!coupon) return { problem: { code: 'COUPON_INVALID' } };

  const used = coupon.usageLimit
    ? await Order.countDocuments({ 'coupon.code': coupon.code, status: HOLDING() }).session(
        session ?? null,
      )
    : 0;
  const state = couponState(coupon, used);
  if (state.id === 'used-up') return { problem: { code: 'COUPON_USED_UP' } };
  if (!state.live) return { problem: { code: 'COUPON_INVALID' } };

  if (subtotal < coupon.minOrder) {
    return {
      problem: {
        code: 'COUPON_MIN_ORDER',
        params: { short: coupon.minOrder - subtotal, code: coupon.code },
      },
    };
  }
  if (coupon.firstOrderOnly || coupon.oncePerCustomer) {
    const mine = { customer: customerId, status: HOLDING() };
    if (coupon.firstOrderOnly && (await Order.exists(mine).session(session ?? null))) {
      return { problem: { code: 'COUPON_FIRST_ORDER_ONLY' } };
    }
    if (
      coupon.oncePerCustomer &&
      (await Order.exists({ ...mine, 'coupon.code': coupon.code }).session(session ?? null))
    ) {
      return { problem: { code: 'COUPON_ALREADY_USED' } };
    }
  }
  return { coupon };
}

/**
 * Whether this shopper may pay on delivery for this total, and if not, why;
 * fee: what COD adds to the total (Settings → Shipping).
 */
function codFor(customer, total, shipping) {
  const fee = shipping.codFee ?? 0;
  return { ...codRule(customer, total + fee, shipping), fee };
}

function codRule(customer, total, shipping) {
  if (!shipping.codEnabled) return { available: false, reason: { code: 'COD_OFF' } };
  if (total > shipping.codLimit) {
    return {
      available: false,
      reason: { code: 'COD_LIMIT', params: { limit: shipping.codLimit } },
    };
  }
  if (customer.codOff) return { available: false, reason: { code: 'COD_OFF_CUSTOMER' } };
  if (COD_NEEDS_CONFIRMED_EMAIL && !customer.emailVerifiedAt) {
    return { available: false, reason: { code: 'COD_EMAIL_UNCONFIRMED' } };
  }
  return { available: true, reason: null };
}

/**
 * The full price of a bag for this shopper:
 * {
 *   lines: [{ slug, size, color, quantity, name, price, mrp, gstRate, available, problem, ... }],
 *   ok: every line can be sold as asked,
 *   totals: { count, mrp, subtotal, couponDiscount, shipping, total, savings },
 *   coupon: { code, type, value, ... } | null,
 *   couponProblem: { code, params } | null,
 *   cod: { available, reason, fee }: totals.total is the online price; COD adds fee,
 *   freeShippingMin,
 * }
 * Lines with a problem are left out of the money.
 */
export async function priceBag({ customer, items, couponCode }, session) {
  const [lines, { shipping: rules }] = await Promise.all([
    priceLines(items, session),
    getSettings(),
  ]);
  const sellable = lines.filter((l) => !l.problem);
  const count = sellable.reduce((n, l) => n + l.quantity, 0);
  const mrp = sellable.reduce((n, l) => n + l.mrp * l.quantity, 0);
  const subtotal = sellable.reduce((n, l) => n + l.price * l.quantity, 0);

  let coupon = null;
  let couponProblem = null;
  if (couponCode && count > 0) {
    const result = await checkCoupon(couponCode, subtotal, customer._id, session);
    coupon = result.coupon ?? null;
    couponProblem = result.problem ?? null;
  }
  const discount = coupon ? couponDiscount(coupon, subtotal) : 0;
  const afterCoupon = subtotal - discount;
  const freeDelivery = coupon?.type === 'shipping' || afterCoupon >= rules.freeShippingMin;
  const deliveryCharge = count === 0 || freeDelivery ? 0 : rules.shippingFee;
  const total = afterCoupon + deliveryCharge;

  return {
    lines,
    ok: lines.length > 0 && lines.every((l) => !l.problem),
    totals: {
      count,
      mrp,
      subtotal,
      couponDiscount: discount,
      shipping: deliveryCharge,
      total,
      savings:
        mrp -
        subtotal +
        discount +
        (coupon?.type === 'shipping' && afterCoupon < rules.freeShippingMin
          ? rules.shippingFee
          : 0),
    },
    coupon: coupon && {
      code: coupon.code,
      type: coupon.type,
      value: coupon.value,
      maxDiscount: coupon.maxDiscount,
      minOrder: coupon.minOrder,
    },
    couponProblem,
    cod: codFor(customer, total, rules),
    freeShippingMin: rules.freeShippingMin,
  };
}
