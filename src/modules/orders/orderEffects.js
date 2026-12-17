import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { Product } from '../catalog/product.model.js';
import { notifyTeam } from '../notifications/notification.service.js';
import { getSettings } from '../settings/settings.service.js';
import { sendNewOrderAlert, sendOrderPlacedEmail } from './orderEmails.js';

/**
 * What happens around an order, shared by checkout (COD), online payments
 * and the admin: stock going out and back, and the "new order" emails.
 */

/**
 * Takes each line off the shelf, only if enough is left, so two shoppers can
 * never buy the same last piece. false: something ran out (the transaction
 * must then be dropped, which also undoes the lines already taken).
 */
export async function takeStock(lines, session) {
  for (const line of lines) {
    const taken = await Product.updateOne(
      {
        _id: line.product,
        status: 'active',
        sizes: mongoose.trusted({
          $elemMatch: { size: line.size, stock: { $gte: line.quantity } },
        }),
      },
      { $inc: { 'sizes.$.stock': -line.quantity } },
      { session },
    );
    if (taken.modifiedCount !== 1) return false;
  }
  return true;
}

/** Puts pieces back on the shelf (cancelled or expired orders), once. */
export async function returnStock(order, session) {
  for (const line of order.items) {
    await Product.updateOne(
      { _id: line.product, 'sizes.size': line.size },
      { $inc: { 'sizes.$.stock': line.quantity } },
      { session },
    );
  }
}

/**
 * Tells the team a new order is waiting, at the store's email (Settings →
 * Store). Nothing is sent while that email is not set.
 */
export function alertTeam(order) {
  Promise.resolve()
    .then(async () => {
      const to = (await getSettings()).store.email;
      if (to) await sendNewOrderAlert(order, { to, adminUrl: env.adminUrl });
    })
    .catch((err) => logger.error({ err, order: order.number }, 'New order alert failed'));
}

/**
 * A real order now exists (COD at once, online once paid): the shopper's
 * "order received" email, the bell in the admin and the team's email.
 * Never fails the request.
 */
export function announceOrder(order) {
  notifyTeam('order_placed', order);
  Promise.resolve()
    .then(() => sendOrderPlacedEmail(order))
    .catch((err) => logger.error({ err, order: order.number }, 'Order email failed'));
  alertTeam(order);
}
