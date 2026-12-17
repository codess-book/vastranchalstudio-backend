import mongoose from 'mongoose';
import { LOW_STOCK } from '../../config/catalog.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { Product } from '../catalog/product.model.js';
import { notifyStock, notifyTeam } from '../notifications/notification.service.js';
import { getSettings } from '../settings/settings.service.js';
import { sendNewOrderAlert, sendOrderPlacedEmail } from './orderEmails.js';

/**
 * What happens around an order, shared by checkout (COD), online payments
 * and the admin: stock going out and back, and the "new order" emails.
 */

/**
 * Takes each line off the shelf, only if enough is left, so two shoppers can
 * never buy the same last piece. null: something ran out (the transaction
 * must then be dropped, which also undoes the lines already taken).
 * Otherwise what is left of each size, from the same atomic update, for
 * stockAlerts() once the transaction is saved.
 */
export async function takeStock(lines, session) {
  const left = [];
  for (const line of lines) {
    const product = await Product.findOneAndUpdate(
      {
        _id: line.product,
        status: 'active',
        sizes: mongoose.trusted({
          $elemMatch: { size: line.size, stock: { $gte: line.quantity } },
        }),
      },
      { $inc: { 'sizes.$.stock': -line.quantity } },
      { new: true, session, projection: { name: 1, sizes: 1 } },
    ).lean();
    if (!product) return null;
    const after = product.sizes.find((s) => s.size === line.size)?.stock ?? 0;
    left.push({
      productId: product._id,
      name: product.name,
      size: line.size,
      taken: line.quantity,
      after,
    });
  }
  return left;
}

/**
 * Tells the team when an order just took a size to LOW_STOCK pieces or
 * fewer, or sold it out: once, at the moment it crosses (not on every
 * order after that). Restocking and selling down again rings again.
 */
export function stockAlerts(left = []) {
  for (const line of left) {
    const before = line.after + line.taken;
    if (line.after === 0) notifyStock('stock_out', line);
    else if (line.after <= LOW_STOCK && before > LOW_STOCK) notifyStock('stock_low', line);
  }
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
