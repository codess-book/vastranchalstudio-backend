import { can, PERMISSIONS } from '../../config/permissions.js';
import { AppError } from '../../utils/AppError.js';
import { todayInIndia } from '../../utils/dates.js';
import { paginateArray } from '../../utils/pagination.js';
import { recordActivity } from '../activity/activity.service.js';
import { Coupon } from './coupon.model.js';

/*
 * Orders arrive with the store's checkout (a later step). Until then no code
 * has been used. TODO(orders): count orders per code in usage() (not
 * cancelled ones): { used, sales, discount, lastUsedAt }.
 */
const usage = async () => new Map();
const NO_USE = Object.freeze({ used: 0, sales: 0, discount: 0, lastUsedAt: null });

const notFound = () => AppError.notFound('COUPON_NOT_FOUND', 'Coupon not found');

/** Whether a code works today, and why not. */
export function couponState(c, used = 0, today = todayInIndia()) {
  if (!c.active) return { id: 'off', live: false };
  if (c.startsOn && today < c.startsOn) return { id: 'scheduled', live: false };
  if (c.endsOn && today > c.endsOn) return { id: 'ended', live: false };
  if (c.usageLimit && used >= c.usageLimit) return { id: 'used-up', live: false };
  return { id: 'live', live: true };
}

/** A coupon for the admin; money figures only for people who may see sales. */
function toCoupon(doc, use, money) {
  const { _id, ...rest } = doc;
  return {
    id: String(_id),
    ...rest,
    used: use.used,
    lastUsedAt: use.lastUsedAt,
    ...(money && { sales: use.sales, discountGiven: use.discount }),
    state: couponState(doc, use.used),
  };
}

const TAB_STATES = { live: ['live'], scheduled: ['scheduled'], ended: ['ended', 'off', 'used-up'] };

/** The coupons list with its tabs. A boutique has tens of codes: filtered in memory. */
export async function listCoupons(req, { tab, q, page, pageSize }) {
  const money = can(req.admin, PERMISSIONS.REPORTS);
  const [docs, uses] = await Promise.all([Coupon.find().sort({ createdAt: -1 }).lean(), usage()]);
  const all = docs.map((d) => toCoupon(d, uses.get(d.code) ?? NO_USE, money));

  const counts = { all: all.length };
  for (const [id, states] of Object.entries(TAB_STATES)) {
    counts[id] = all.filter((c) => states.includes(c.state.id)).length;
  }
  const query = q.toUpperCase();
  const rows = all.filter(
    (c) => (!tab || TAB_STATES[tab].includes(c.state.id)) && (!query || c.code.includes(query)),
  );
  return { ...paginateArray(rows, { page, pageSize }), counts };
}

export async function getCoupon(req, id) {
  const doc = await Coupon.findById(id).lean();
  if (!doc) throw notFound();
  const use = (await usage()).get(doc.code) ?? NO_USE;
  return toCoupon(doc, use, can(req.admin, PERMISSIONS.REPORTS));
}

const codeTaken = (code) =>
  AppError.conflict('COUPON_CODE_TAKEN', 'Another coupon has this code', {
    field: 'code',
    params: { code },
  });

const log = (req, action, coupon, data) =>
  recordActivity(req, { action, target: { kind: 'coupon', id: coupon._id }, data });

export async function createCoupon(req, body) {
  if (await Coupon.exists({ code: body.code })) throw codeTaken(body.code);
  let coupon;
  try {
    coupon = await Coupon.create(body);
  } catch (err) {
    if (err?.code === 11000) throw codeTaken(body.code);
    throw err;
  }
  await log(req, 'coupon.created', coupon, { code: coupon.code });
  return getCoupon(req, coupon._id);
}

export async function updateCoupon(req, id, body) {
  const existing = await Coupon.findById(id).lean();
  if (!existing) throw notFound();
  if (existing.code !== body.code) {
    // Orders store the code, so a used one keeps its name.
    if (((await usage()).get(existing.code)?.used ?? 0) > 0) {
      throw AppError.conflict('COUPON_CODE_LOCKED', 'A used code cannot be renamed', {
        field: 'code',
        params: { code: existing.code },
      });
    }
    const other = await Coupon.findOne({ code: body.code }, '_id').lean();
    if (other && String(other._id) !== id) throw codeTaken(body.code);
  }
  try {
    await Coupon.updateOne({ _id: id }, body, { runValidators: true });
  } catch (err) {
    if (err?.code === 11000) throw codeTaken(body.code);
    throw err;
  }
  await log(req, 'coupon.updated', existing, { code: body.code });
  return getCoupon(req, id);
}

/** Only a code never used can be deleted; others are turned off instead. */
export async function deleteCoupon(req, id) {
  const coupon = await Coupon.findById(id).lean();
  if (!coupon) throw notFound();
  if (((await usage()).get(coupon.code)?.used ?? 0) > 0) {
    throw AppError.conflict('COUPON_IN_USE', 'This code has been used: turn it off instead');
  }
  await Coupon.deleteOne({ _id: id });
  await log(req, 'coupon.deleted', coupon, { code: coupon.code });
  return { id };
}
