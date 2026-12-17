import mongoose from 'mongoose';
import { COUNTED_STATUSES } from '../../config/orders.js';
import { can, PERMISSIONS } from '../../config/permissions.js';
import { Customer } from '../account/customer.model.js';
import { listStock } from '../catalog/stock.service.js';
import { Order } from './order.model.js';
import { countWaitingReturns } from '../returns/return.service.js';

/**
 * GET /admin/dashboard?range=today|7d|30d|90d: the admin's first page.
 *
 *   kpis        [this period, the period before] for sales, orders, average
 *               order and new customers
 *   series      the period in columns (hours, days or weeks)
 *   topProducts, categories, payments   for the period
 *   attention   work waiting for the team, whatever the period
 *   recentOrders the latest orders
 *
 * Days are Indian calendar days, whatever the server's timezone. Money
 * (sales, average, revenue) only for people who may see reports; staff get
 * the counts and the work. Cancelled and unpaid orders are not sales.
 *
 * A boutique has hundreds of orders a month, so the period's orders are
 * read once (only the fields needed) and summed here.
 * TODO(scale): move the sums into an aggregation past ~20,000 orders a quarter.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const IST = 5.5 * HOUR;
const T = (q) => mongoose.trusted(q);

/** Big cash-on-delivery orders worth a quick confirmation call (same as the admin). */
export const COD_CALL_ABOVE = 5000;

export const RANGES = Object.freeze(['today', '7d', '30d', '90d']);

/** Midnight in India for the day `ms` falls on, as a UTC timestamp. */
const startOfIndianDay = (ms) => Math.floor((ms + IST) / DAY) * DAY - IST;

/** This period, the one before, and its columns. */
export function periodFor(range, now = Date.now()) {
  const today = startOfIndianDay(now);
  if (range === 'today') {
    const hours = Math.floor((now - today) / HOUR) + 1;
    return {
      start: today,
      end: now,
      prevStart: today - DAY,
      prevEnd: now - DAY,
      bucket: 'hour',
      buckets: Array.from({ length: hours }, (_, h) => ({
        start: today + h * HOUR,
        end: today + (h + 1) * HOUR,
      })),
    };
  }
  const days = range === '7d' ? 7 : range === '30d' ? 30 : 91;
  const step = range === '90d' ? 7 : 1;
  const start = today - (days - 1) * DAY;
  const buckets = [];
  for (let t = start; t <= today; t += step * DAY) {
    buckets.push({ start: t, end: Math.min(t + step * DAY, today + DAY) });
  }
  return {
    start,
    end: now,
    prevStart: start - days * DAY,
    prevEnd: start,
    bucket: range === '7d' ? 'weekday' : step === 1 ? 'day' : 'week',
    buckets,
  };
}

const iso = (ms) => new Date(ms).toISOString();

function summarise(orders, start, end) {
  const list = orders.filter((o) => {
    const t = o.createdAt.getTime();
    return t >= start && t < end;
  });
  const sales = list.reduce((n, o) => n + o.totals.total, 0);
  return {
    list,
    sales,
    orders: list.length,
    average: list.length ? Math.round(sales / list.length) : 0,
  };
}

export async function getDashboard(req, { range }) {
  const now = Date.now();
  const period = periodFor(range, now);
  const money = can(req.admin, PERMISSIONS.REPORTS);

  const counted = { status: T({ $in: COUNTED_STATUSES }) };
  const [orders, newNow, newBefore, waiting, recent, stock, returnsWaiting] = await Promise.all([
    Order.find(
      { ...counted, createdAt: T({ $gte: new Date(period.prevStart), $lt: new Date(now) }) },
      'createdAt totals.total payment.method items.product items.slug items.name items.image items.category items.quantity items.price',
    ).lean(),
    Customer.countDocuments({
      createdAt: T({ $gte: new Date(period.start), $lt: new Date(period.end) }),
    }),
    Customer.countDocuments({
      createdAt: T({ $gte: new Date(period.prevStart), $lt: new Date(period.prevEnd) }),
    }),
    Order.aggregate([
      { $match: { status: { $in: ['placed', 'confirmed', 'packed'] } } },
      {
        $group: {
          _id: '$status',
          n: { $sum: 1 },
          bigCod: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$status', 'placed'] },
                    { $eq: ['$payment.method', 'cod'] },
                    { $gte: ['$totals.total', COD_CALL_ABOVE] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
    Order.find(
      { status: T({ $nin: ['pending_payment', 'expired'] }) },
      'number createdAt address.name address.city items.quantity totals.total payment.method status',
    )
      .sort({ createdAt: -1 })
      .limit(6)
      .lean(),
    listStock({ tab: 'low', page: 1, pageSize: 1 }),
    countWaitingReturns(),
  ]);

  const current = summarise(orders, period.start, period.end);
  const previous = summarise(orders, period.prevStart, period.prevEnd);

  const series = period.buckets.map((b) => {
    const part = summarise(current.list, b.start, b.end);
    return {
      start: iso(b.start),
      end: iso(b.end),
      orders: part.orders,
      ...(money && { sales: part.sales }),
    };
  });

  const byProduct = new Map();
  const byCategory = new Map();
  const byPayment = new Map();
  for (const order of current.list) {
    byPayment.set(order.payment.method, (byPayment.get(order.payment.method) ?? 0) + 1);
    for (const item of order.items) {
      const revenue = item.price * item.quantity;
      const row = byProduct.get(item.slug) ?? {
        id: String(item.product),
        slug: item.slug,
        name: item.name,
        image: item.image,
        units: 0,
        revenue: 0,
      };
      row.units += item.quantity;
      row.revenue += revenue;
      byProduct.set(item.slug, row);
      byCategory.set(item.category, (byCategory.get(item.category) ?? 0) + revenue);
    }
  }
  const categoryTotal = [...byCategory.values()].reduce((a, b) => a + b, 0);
  const queue = new Map(waiting.map((w) => [w._id, w]));

  return {
    range,
    bucket: period.bucket,
    kpis: {
      orders: [current.orders, previous.orders],
      newCustomers: [newNow, newBefore],
      ...(money && {
        sales: [current.sales, previous.sales],
        average: [current.average, previous.average],
      }),
    },
    series,
    topProducts: [...byProduct.values()]
      .sort((a, b) => b.units - a.units || b.revenue - a.revenue)
      .slice(0, 5)
      .map(({ revenue, ...row }) => ({ ...row, ...(money && { revenue }) })),
    categories: money
      ? [...byCategory.entries()]
          .map(([label, revenue]) => ({
            label,
            revenue,
            share: categoryTotal ? revenue / categoryTotal : 0,
          }))
          .sort((a, b) => b.revenue - a.revenue)
      : [],
    payments: [...byPayment.entries()]
      .map(([method, count]) => ({ method, orders: count, share: count / current.orders }))
      .sort((a, b) => b.orders - a.orders),
    attention: {
      toConfirm: queue.get('placed')?.n ?? 0,
      toPack: queue.get('confirmed')?.n ?? 0,
      toShip: queue.get('packed')?.n ?? 0,
      bigCod: queue.get('placed')?.bigCod ?? 0,
      returns: returnsWaiting,
      lowStock: stock.counts.low,
      wanted: stock.shoppersWaiting,
      wantedSizes: stock.counts.waiting,
    },
    recentOrders: recent.map((o) => ({
      id: String(o._id),
      number: o.number,
      customer: o.address.name,
      city: o.address.city,
      items: o.items.reduce((n, i) => n + i.quantity, 0),
      // Each order's amount is part of handling it (COD); only sums are reports.
      total: o.totals.total,
      paymentMethod: o.payment.method,
      status: o.status,
      placedAt: o.createdAt,
    })),
    generatedAt: iso(now),
  };
}
