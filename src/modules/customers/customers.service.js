import mongoose from 'mongoose';
import {
  CUSTOMER_SORTS,
  CUSTOMER_TABS,
  MAX_CUSTOMER_NOTES,
  NEW_WITHIN_DAYS,
  QUIET_AFTER_DAYS,
} from '../../config/customers.js';
import { COUNTED_STATUSES } from '../../config/orders.js';
import { can, PERMISSIONS } from '../../config/permissions.js';
import { AppError } from '../../utils/AppError.js';
import { recordActivity } from '../activity/activity.service.js';
import { Customer } from '../account/customer.model.js';
import { Order } from '../orders/order.model.js';
import { Return } from '../returns/return.model.js';
import { getSettings } from '../settings/settings.service.js';

/**
 * The admin's Customers page: who buys, how often, and what to watch for.
 *
 * Numbers come from orders (placed and later, not cancelled or unpaid) and
 * returns (money sent back is taken off "spent"). What someone has spent is
 * only for people who may see sales (REPORTS): staff never get it, not even
 * as a tab or a sort.
 *
 * The list is worked out in memory from one grouped query per collection:
 * fine for a growing store (tens of thousands of customers). Past that, keep
 * these figures on the customer document as orders change.
 */
const T = (q) => mongoose.trusted(q);
const DAY = 86_400_000;
const PAGE_SIZE = 25;

const notFound = () => AppError.notFound('CUSTOMER_NOT_FOUND', 'Customer not found');
const seesMoney = (req) => can(req.admin, PERMISSIONS.REPORTS);
const actor = (req) => ({ id: req.admin.id, name: req.admin.name, role: req.admin.role });

/** Orders, cancellations, money and dates for every customer (or some). */
async function figures(match = {}) {
  const [orders, returns] = await Promise.all([
    Order.aggregate([
      { $match: { ...match, status: { $nin: ['pending_payment', 'expired'] } } },
      {
        $group: {
          _id: '$customer',
          orders: { $sum: { $cond: [{ $in: ['$status', COUNTED_STATUSES] }, 1, 0] } },
          cancelled: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } },
          total: {
            $sum: { $cond: [{ $in: ['$status', COUNTED_STATUSES] }, '$totals.total', 0] },
          },
          first: { $min: '$createdAt' },
          last: { $max: '$createdAt' },
        },
      },
    ]),
    Return.aggregate([
      { $match: { ...match, status: { $nin: ['cancelled', 'rejected'] } } },
      {
        $group: {
          _id: '$customer',
          returns: { $sum: 1 },
          refunded: {
            $sum: {
              $cond: [{ $eq: ['$refund.status', 'processed'] }, '$refundAmount', 0],
            },
          },
        },
      },
    ]),
  ]);
  const byId = new Map();
  for (const o of orders) {
    byId.set(String(o._id), {
      orders: o.orders,
      cancelled: o.cancelled,
      spent: o.total,
      returns: 0,
      firstOrderAt: o.first,
      lastOrderAt: o.last,
    });
  }
  for (const r of returns) {
    const row = byId.get(String(r._id));
    if (!row) continue;
    row.returns = r.returns;
    row.spent -= r.refunded;
  }
  return byId;
}

const EMPTY = {
  orders: 0,
  cancelled: 0,
  spent: 0,
  returns: 0,
  firstOrderAt: null,
  lastOrderAt: null,
};

function tags(customer, stats, topSpend, now) {
  return {
    isNew: new Date(customer.createdAt).getTime() >= now - NEW_WITHIN_DAYS * DAY,
    isRepeat: stats.orders >= 2,
    isTop: stats.spent >= topSpend,
    isQuiet:
      stats.lastOrderAt !== null &&
      new Date(stats.lastOrderAt).getTime() < now - QUIET_AFTER_DAYS * DAY,
  };
}

const IN_TAB = {
  '': () => true,
  new: (c) => c.isNew,
  repeat: (c) => c.isRepeat,
  top: (c) => c.isTop,
  quiet: (c) => c.isQuiet,
};

const time = (d) => (d ? new Date(d).getTime() : 0);
const SORTERS = {
  recent: (a, b) =>
    time(b.lastOrderAt) - time(a.lastOrderAt) || time(b.joinedAt) - time(a.joinedAt),
  joined: (a, b) => time(b.joinedAt) - time(a.joinedAt),
  orders: (a, b) => b.orders - a.orders || time(b.lastOrderAt) - time(a.lastOrderAt),
  spent: (a, b) => b.spent - a.spent,
};

function matches(c, needle) {
  if (!needle) return true;
  const digits = needle.replace(/\D/g, '');
  return (
    c.name.toLowerCase().includes(needle) ||
    c.email.toLowerCase().includes(needle) ||
    (digits.length >= 4 && (c.phone ?? '').includes(digits))
  );
}

const defaultAddress = (c) => c.addresses?.find((a) => a.isDefault) ?? c.addresses?.[0] ?? null;

/** A row or tag set without what someone spent (for people without REPORTS). */
function withoutMoney(row) {
  const copy = { ...row };
  delete copy.spent;
  delete copy.isTop;
  return copy;
}

/** Every customer as a row, searched, in the asked tab and order. */
async function rows(req, { tab = '', q = '', sort = 'recent' }) {
  const money = seesMoney(req);
  const allowed = (list, id) => list.some((x) => x.id === id && (money || !x.money));
  const safeTab = allowed(CUSTOMER_TABS, tab) ? tab : '';
  const safeSort = allowed(CUSTOMER_SORTS, sort) ? sort : 'recent';
  const now = Date.now();

  const [customers, stats, settings] = await Promise.all([
    Customer.find(
      { status: mongoose.trusted({ $ne: 'deleted' }) },
      'name email phone addresses createdAt codOff',
    ).lean(),
    figures(),
    getSettings(),
  ]);
  const topSpend = settings.customers.topSpend;
  const all = customers.map((c) => {
    const s = stats.get(String(c._id)) ?? EMPTY;
    const home = defaultAddress(c);
    return {
      id: String(c._id),
      name: c.name,
      email: c.email,
      phone: c.phone || home?.phone || '',
      city: home?.city ?? '',
      state: home?.state ?? '',
      joinedAt: c.createdAt,
      codOff: Boolean(c.codOff),
      ...s,
      ...tags(c, s, topSpend, now),
    };
  });

  const needle = q.trim().toLowerCase();
  const searched = all.filter((c) => matches(c, needle));
  const counts = Object.fromEntries(
    CUSTOMER_TABS.filter((t) => money || !t.money).map((t) => [
      t.id || 'all',
      searched.filter(IN_TAB[t.id]).length,
    ]),
  );
  const items = searched.filter(IN_TAB[safeTab]).sort(SORTERS[safeSort]);
  // Staff never get money: not the figure, not the "top" tag that gives it away.
  const strip = money ? (c) => c : withoutMoney;
  return { items: items.map(strip), counts, tab: safeTab, sort: safeSort, now: new Date(now) };
}

/** GET /admin/customers?tab=&q=&sort=&page= */
export async function listCustomers(req, { page = 1, ...filters }) {
  const result = await rows(req, filters);
  const total = result.items.length;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = Math.min(Math.max(1, page), pageCount);
  return {
    ...result,
    items: result.items.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE),
    pagination: { page: current, pageSize: PAGE_SIZE, total, pageCount },
  };
}

/** GET /admin/customers/export: the same list as CSV rows (owner only: everyone's phone). */
export async function exportCustomers(req, filters) {
  const { items } = await rows(req, filters);
  await recordActivity(req, {
    action: 'customers.exported',
    target: { kind: 'customers', id: 'all' },
    data: { count: items.length, tab: filters.tab ?? '' },
  });
  const date = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
  return [
    [
      'Name',
      'Phone (India)',
      'Email',
      'City',
      'State',
      'Orders',
      'Spent (₹)',
      'Last order',
      'Joined',
    ],
    ...items.map((c) => [
      c.name,
      c.phone,
      c.email,
      c.city,
      c.state,
      c.orders,
      c.spent ?? '',
      date(c.lastOrderAt),
      date(c.joinedAt),
    ]),
  ];
}

/** The n most common values, most common first. */
const mostCommon = (values, n) =>
  [...values.reduce((map, v) => map.set(v, (map.get(v) ?? 0) + 1), new Map())]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([value, count]) => ({ value, count }));

const byView = (by) => ({ kind: 'admin', name: by?.name ?? '', role: by?.role ?? null });

/** GET /admin/customers/:id: the profile, with their orders and what they buy. */
export async function getCustomer(req, id) {
  if (!mongoose.isValidObjectId(id)) throw notFound();
  const customer = await Customer.findById(id).lean();
  if (!customer) throw notFound();
  const money = seesMoney(req);
  const [orders, returns, stats, settings] = await Promise.all([
    Order.find({ customer: customer._id, status: T({ $nin: ['pending_payment', 'expired'] }) })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean(),
    Return.find({ customer: customer._id }).sort({ createdAt: 1 }).lean(),
    figures({ customer: customer._id }),
    getSettings(),
  ]);
  const s = stats.get(String(customer._id)) ?? EMPTY;
  const now = Date.now();

  // What they buy, so support can suggest a size or a new arrival.
  const pieces = orders
    .filter((o) => COUNTED_STATUSES.includes(o.status))
    .flatMap((o) => o.items.flatMap((item) => Array(item.quantity).fill(item)));
  const sizes = mostCommon(
    pieces.map((p) => p.size).filter((size) => size !== 'Free Size'),
    2,
  );
  const categories = mostCommon(
    pieces.map((p) => p.category),
    3,
  );

  // Every address they've had things sent to (and saved ones), most used first.
  const key = (a) =>
    JSON.stringify({
      line: [a.line1, a.line2, a.landmark].filter(Boolean).join(', '),
      city: a.city,
      state: a.state,
      pincode: a.pincode,
    });
  const used = mostCommon(
    orders.map((o) => key(o.address)),
    5,
  );
  const saved = (customer.addresses ?? []).map(key).filter((k) => !used.some((u) => u.value === k));
  const addresses = [...used, ...saved.map((value) => ({ value, count: 0 }))]
    .slice(0, 6)
    .map(({ value, count }) => ({ ...JSON.parse(value), count }));

  const openReturn = (orderId) => {
    const mine = returns.filter((r) => String(r.order.id) === String(orderId));
    const current =
      mine.find((r) => ['requested', 'pickup_scheduled', 'picked_up'].includes(r.status)) ??
      mine.filter((r) => r.status !== 'cancelled').at(-1);
    return current ? { id: current.number, status: current.status } : null;
  };

  const { spent, ...rest } = s;
  const home = defaultAddress(customer);
  return {
    id: String(customer._id),
    name: customer.name,
    email: customer.email,
    phone: customer.phone || home?.phone || orders[0]?.contact?.phone || '',
    joinedAt: customer.createdAt,
    emailConfirmed: Boolean(customer.emailVerifiedAt),
    notes: (customer.notes ?? []).map((n) => ({
      id: String(n._id),
      text: n.text,
      at: n.at,
      by: byView(n.by),
    })),
    codOff: customer.codOff
      ? { reason: customer.codOff.reason, at: customer.codOff.at, by: byView(customer.codOff.by) }
      : null,
    stats: money ? { ...rest, spent, average: s.orders ? Math.round(spent / s.orders) : 0 } : rest,
    ...(money
      ? tags(customer, s, settings.customers.topSpend, now)
      : withoutMoney(tags(customer, s, settings.customers.topSpend, now))),
    sizes,
    categories,
    addresses,
    orders: orders.map((o) => ({
      id: String(o._id),
      number: o.number,
      placedAt: o.createdAt,
      status: o.status,
      ...(money && { total: o.totals.total }),
      paymentMethod: o.payment.method,
      units: o.items.reduce((n, i) => n + i.quantity, 0),
      image: o.items[0]?.image ?? null,
      return: openReturn(o._id),
    })),
    now: new Date(now),
  };
}

/** POST /admin/customers/:id/notes { text }: for the team, never shown to the shopper. */
export async function addNote(req, id, { text }) {
  if (!mongoose.isValidObjectId(id)) throw notFound();
  const note = { _id: new mongoose.Types.ObjectId(), text, at: new Date(), by: actor(req) };
  const updated = await Customer.findOneAndUpdate(
    { _id: id, [`notes.${MAX_CUSTOMER_NOTES - 1}`]: T({ $exists: false }) },
    { $push: { notes: note } },
    { new: true, projection: { _id: 1 } },
  ).lean();
  if (!updated) {
    if (!(await Customer.exists({ _id: id }))) throw notFound();
    throw AppError.unprocessable('NOTES_FULL', 'This customer has too many notes', {
      params: { max: MAX_CUSTOMER_NOTES },
    });
  }
  return { id: String(note._id), text: note.text, at: note.at, by: byView(note.by) };
}

/**
 * PUT /admin/customers/:id/cod { allowed, reason }: turn Cash on Delivery off
 * for this person (with why), or back on. Checkout reads it on every quote.
 */
export async function setCod(req, id, { allowed, reason }) {
  if (!mongoose.isValidObjectId(id)) throw notFound();
  const codOff = allowed ? null : { reason, by: actor(req), at: new Date() };
  const updated = await Customer.findByIdAndUpdate(id, { $set: { codOff } }, { new: true }).lean();
  if (!updated) throw notFound();
  await recordActivity(req, {
    action: allowed ? 'customer.cod_on' : 'customer.cod_off',
    target: { kind: 'customer', id: updated._id },
    data: allowed ? {} : { reason },
  });
  return { allowed };
}
