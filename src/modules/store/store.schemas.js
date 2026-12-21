import { z } from 'zod';
import {
  DISCOUNT_STEPS,
  MAX_STORE_PAGE_SIZE,
  PRICE_RANGES,
  SORTS,
  STORE_PAGE_SIZE,
} from '../../config/store.js';
import { optionalText, phone, pincode, text, email } from '../../utils/schemas.js';

/*
 * What the shop website sends. Shoppers' links get shared and edited by
 * hand, so unknown filter values are ignored rather than refused.
 */

const list = z
  .string()
  .max(300)
  .optional()
  .catch(undefined)
  .transform((value) => (value ? value.split(',').filter(Boolean).slice(0, 20) : []));

const oneOf = (values) =>
  z
    .string()
    .optional()
    .catch(undefined)
    .transform((value) => (values.includes(value) ? value : null));

export const listingQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000).catch(1).default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_STORE_PAGE_SIZE)
    .catch(STORE_PAGE_SIZE)
    .default(STORE_PAGE_SIZE),
  size: list,
  color: list,
  price: oneOf(Object.keys(PRICE_RANGES)),
  discount: oneOf(DISCOUNT_STEPS),
  sort: oneOf(SORTS).transform((sort) => sort ?? 'recommended'),
});

export const searchQuery = listingQuery.extend({
  q: z.string().trim().max(100).catch('').default(''),
});

export const suggestQuery = z.object({ q: z.string().trim().max(100).catch('').default('') });

const slug = z.string().trim().max(80);
export const slugParams = z.object({ slug });

export const pincodeParams = z.object({ pincode });

export const reviewsQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000).catch(1).default(1),
  limit: z.coerce.number().int().min(1).max(20).catch(5).default(5),
  sort: z.enum(['recent', 'highest', 'lowest', 'helpful']).catch('recent').default('recent'),
});

export const reviewBody = z.object({
  rating: z.number({ error: 'RATING_REQUIRED' }).int().min(1, 'RATING_REQUIRED').max(5),
  title: optionalText(80),
  body: text(1000, { min: 20, required: 'REVIEW_TOO_SHORT' }),
  name: text(60, { required: 'NAME_REQUIRED' }),
  size: optionalText(20),
});

export const stockAlertBody = z.object({
  size: text(20, { required: 'SIZE_REQUIRED' }),
  phone,
  // Optional: with it the shopper is emailed by itself when the size is back.
  email: z
    .union([z.literal(''), email])
    .optional()
    .transform((v) => v || null),
});

export const couponCheckBody = z.object({
  code: z.string().trim().min(1, 'COUPON_REQUIRED').max(30),
  subtotal: z.number().min(0).max(10_000_000),
});
