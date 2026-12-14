import mongoose from 'mongoose';
import { AppError } from '../../utils/AppError.js';
import { Product } from '../catalog/product.model.js';
import { cardsByIds, liveIdsBySlug } from '../store/catalog.service.js';
import { Customer, MAX_WISHLIST } from './customer.model.js';

/**
 * The wishlist saved to the account, newest first. Products are stored by
 * id, so a renamed product (new slug) stays saved. Changes are single
 * atomic updates, so two tabs saving at once never lose an item.
 */

const wishlistFull = () =>
  AppError.unprocessable('WISHLIST_FULL', 'The wishlist is full', {
    params: { count: MAX_WISHLIST },
  });

/** Cards of the saved products that are on the shop now. */
export async function listWishlist(customerId) {
  const customer = await Customer.findById(customerId, 'wishlist').lean();
  return cardsByIds(customer.wishlist.map((item) => item.product));
}

export async function addToWishlist(customerId, slug) {
  const id = (await liveIdsBySlug([slug])).get(slug);
  if (!id) throw AppError.notFound('PRODUCT_NOT_FOUND', 'Product not found');

  const { modifiedCount } = await Customer.updateOne(
    {
      _id: customerId,
      'wishlist.product': mongoose.trusted({ $ne: id }),
      [`wishlist.${MAX_WISHLIST - 1}`]: mongoose.trusted({ $exists: false }),
    },
    { $push: { wishlist: { $each: [{ product: id, addedAt: new Date() }], $position: 0 } } },
  );
  if (!modifiedCount && !(await Customer.exists({ _id: customerId, 'wishlist.product': id }))) {
    throw wishlistFull();
  }
  return { slug, saved: true };
}

/**
 * Removing something not saved is fine: the answer is the same. Works for a
 * product taken off the shop too, so it can always be cleared.
 */
export async function removeFromWishlist(customerId, slug) {
  const product = await Product.findOne({ slug }, '_id').lean();
  if (product) {
    await Customer.updateOne(
      { _id: customerId },
      { $pull: { wishlist: { product: product._id } } },
    );
  }
  return { slug, saved: false };
}

/**
 * After signing in: adds what was saved on the phone (newest first) to the
 * account, skipping what is already there and what no longer fits.
 */
export async function mergeWishlist(customerId, slugs) {
  const customer = await Customer.findById(customerId, 'wishlist').lean();
  const have = new Set(customer.wishlist.map((item) => String(item.product)));
  const ids = await liveIdsBySlug([...new Set(slugs)]);
  const room = MAX_WISHLIST - customer.wishlist.length;

  const now = Date.now();
  const adding = [...new Set(slugs)]
    .map((slug) => ids.get(slug))
    .filter((id) => id && !have.has(String(id)))
    .slice(0, Math.max(0, room))
    // Keep the phone's order, each a moment newer than the next.
    .map((product, i) => ({ product, addedAt: new Date(now - i) }));

  if (adding.length) {
    await Customer.updateOne(
      { _id: customerId },
      { $push: { wishlist: { $each: adding, $position: 0, $slice: MAX_WISHLIST } } },
    );
  }
  return listWishlist(customerId);
}
