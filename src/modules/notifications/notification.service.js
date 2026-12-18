import mongoose from 'mongoose';
import { logger } from '../../config/logger.js';
import { PERMISSIONS, permissionsFor } from '../../config/permissions.js';
import { Notification } from './notification.model.js';

/**
 * The bell in the admin: what happened to orders that someone should look
 * at. Written by the order and payment code; read by each team member, who
 * sees only what their role may handle.
 */
const T = (q) => mongoose.trusted(q);
export const LIST_SIZE = 30;

/** Records it for the team. Never fails the shopper's request. */
export function notifyTeam(type, order, { permission = PERMISSIONS.ORDERS, ret } = {}) {
  return Notification.create({
    type,
    permission,
    order: { id: order._id, number: order.number },
    ...(ret && {
      returnRequest: { id: ret._id, number: ret.number, item: ret.item?.name ?? null },
      // The money at stake is the refund, not the order total.
    }),
    data: {
      customer: order.address?.name ?? order.contact?.name ?? '',
      city: order.address?.city ?? '',
      total: ret ? ret.refundAmount : (order.totals?.total ?? 0),
      method: order.payment?.method ?? null,
      items: ret
        ? ret.item.quantity
        : (order.items ?? []).reduce((n, line) => n + line.quantity, 0),
    },
  }).catch((err) => {
    logger.error({ err, type, order: order.number }, 'Could not record a team notification');
    return null;
  });
}

/** A size running low or sold out: for the people who manage products. */
export function notifyStock(type, { productId, name, size, after }) {
  return Notification.create({
    type,
    permission: PERMISSIONS.PRODUCTS,
    product: { id: productId, name, size, stock: after },
  }).catch((err) => {
    logger.error(
      { err, type, product: String(productId) },
      'Could not record a stock notification',
    );
    return null;
  });
}

const meId = (admin) => new mongoose.Types.ObjectId(String(admin.id));
/** What this person may see and has not cleared away. */
const mine = (admin) => ({
  permission: T({ $in: permissionsFor(admin.role) }),
  dismissedBy: T({ $ne: meId(admin) }),
});

/** GET /admin/notifications → { items (newest first), unread } */
export async function listNotifications(req) {
  const me = meId(req.admin);
  const filter = mine(req.admin);
  const [rows, unread] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).limit(LIST_SIZE).lean(),
    Notification.countDocuments({ ...filter, readBy: T({ $ne: me }) }),
  ]);
  return {
    items: rows.map((n) => ({
      id: String(n._id),
      type: n.type,
      order: n.order?.id ? { id: String(n.order.id), number: n.order.number } : null,
      returnRequest: n.returnRequest?.number
        ? { number: n.returnRequest.number, item: n.returnRequest.item }
        : null,
      message: n.message?.number ? { number: n.message.number, topic: n.message.topic } : null,
      product: n.product?.id
        ? {
            id: String(n.product.id),
            name: n.product.name,
            size: n.product.size,
            stock: n.product.stock,
          }
        : null,
      data: n.data,
      createdAt: n.createdAt,
      read: n.readBy.some((id) => id.equals(me)),
    })),
    unread,
  };
}

/**
 * POST /admin/notifications/dismiss { ids? }: off my list (these, or all of
 * mine). Only for me: the rest of the team still sees them.
 */
export async function dismiss(req, { ids }) {
  const filter = mine(req.admin);
  if (ids?.length) filter._id = T({ $in: ids });
  const me = meId(req.admin);
  await Notification.updateMany(filter, { $addToSet: { dismissedBy: me, readBy: me } });
  return listNotifications(req);
}

/** POST /admin/notifications/read { ids? }: these, or all of mine, as read by me. */
export async function markRead(req, { ids }) {
  const filter = mine(req.admin);
  if (ids?.length) filter._id = T({ $in: ids });
  await Notification.updateMany(filter, { $addToSet: { readBy: meId(req.admin) } });
  return listNotifications(req);
}
