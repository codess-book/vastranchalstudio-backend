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
export function notifyTeam(type, order, { permission = PERMISSIONS.ORDERS } = {}) {
  return Notification.create({
    type,
    permission,
    order: { id: order._id, number: order.number },
    data: {
      customer: order.address?.name ?? order.contact?.name ?? '',
      city: order.address?.city ?? '',
      total: order.totals?.total ?? 0,
      method: order.payment?.method ?? null,
      items: (order.items ?? []).reduce((n, line) => n + line.quantity, 0),
    },
  }).catch((err) => {
    logger.error({ err, type, order: order.number }, 'Could not record a team notification');
    return null;
  });
}

const mine = (admin) => ({ permission: T({ $in: permissionsFor(admin.role) }) });
const meId = (admin) => new mongoose.Types.ObjectId(String(admin.id));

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
      data: n.data,
      createdAt: n.createdAt,
      read: n.readBy.some((id) => id.equals(me)),
    })),
    unread,
  };
}

/** POST /admin/notifications/read { ids? }: these, or all of mine, as read by me. */
export async function markRead(req, { ids }) {
  const filter = mine(req.admin);
  if (ids?.length) filter._id = T({ $in: ids });
  await Notification.updateMany(filter, { $addToSet: { readBy: meId(req.admin) } });
  return listNotifications(req);
}
