import { AppError } from '../../utils/AppError.js';
import { couponState } from '../coupons/coupon.service.js';
import { Coupon } from '../coupons/coupon.model.js';
import { couponUsage } from '../orders/orderStats.js';
import { getSettings } from '../settings/settings.service.js';

/** GET /store/settings: what the shop shows and charges (team-only parts left out). */
export async function storeSettings() {
  const { store, legal, shipping, returns, topBar } = await getSettings();
  return { store, legal, shipping, returns, topBar };
}

const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;

/** How a coupon is described in the bag: { title, detail }. */
export function describeForShopper(c) {
  const above = c.minOrder > 0 ? ` on orders above ${rupees(c.minOrder)}` : '';
  const first = c.firstOrderOnly ? ' your first order' : '';
  if (c.type === 'percent') {
    return {
      title: `${c.value}% off${first}`,
      detail: `${c.maxDiscount ? `Up to ${rupees(c.maxDiscount)} off` : 'Discount'}${above}.`,
    };
  }
  if (c.type === 'flat') {
    return {
      title: `Flat ${rupees(c.value)} off${first}`,
      detail: `Save ${rupees(c.value)}${above}.`,
    };
  }
  return {
    title: `Free shipping${first ? ` on${first}` : ''}`,
    detail: c.minOrder > 0 ? `Free delivery${above}.` : 'Free delivery on any order.',
  };
}

const toShopper = (c) => ({
  code: c.code,
  type: c.type,
  value: c.value,
  maxDiscount: c.maxDiscount,
  minOrder: c.minOrder,
  firstOrderOnly: c.firstOrderOnly,
  ...describeForShopper(c),
});

/** GET /store/coupons: codes working today that the team chose to show in the bag. */
export async function bagCoupons() {
  const [docs, uses] = await Promise.all([
    Coupon.find({ showInBag: true, active: true }).sort({ createdAt: -1 }).lean(),
    couponUsage({ holding: true }),
  ]);
  // Used-up codes drop out.
  return docs.filter((c) => couponState(c, uses.get(c.code)?.used ?? 0).live).map(toShopper);
}

/**
 * POST /store/coupons/check: whether a typed code works for this bag.
 * Checked again when the order is placed (with the shopper's past orders
 * for "first order only" and "once per customer").
 */
export async function checkCoupon({ code, subtotal }) {
  const doc = await Coupon.findOne({ code: code.toUpperCase() }).lean();
  const used = doc?.usageLimit
    ? ((await couponUsage({ holding: true })).get(doc.code)?.used ?? 0)
    : 0;
  if (doc && couponState(doc, used).id === 'used-up') {
    throw AppError.unprocessable('COUPON_USED_UP', 'This coupon has been fully used.', {
      field: 'code',
    });
  }
  if (!doc || !couponState(doc).live) {
    throw AppError.unprocessable('COUPON_INVALID', 'This coupon code is not valid.', {
      field: 'code',
    });
  }
  if (subtotal < doc.minOrder) {
    throw AppError.unprocessable(
      'COUPON_MIN_ORDER',
      `Add ${rupees(doc.minOrder - subtotal)} more to use ${doc.code}.`,
      { field: 'code', params: { short: doc.minOrder - subtotal, code: doc.code } },
    );
  }
  return toShopper(doc);
}
