import mongoose from 'mongoose';
import { z } from 'zod';
import { isOurMedia } from '../services/media/index.js';

/**
 * Building blocks for request schemas. Messages are error codes, which the
 * clients translate (the admin's errors.json); numbers like `max` travel as
 * params, so "Keep this under {{max}} letters" fills itself in.
 */

/** A MongoDB id in a URL or body. */
export const objectId = z
  .string()
  .refine((value) => mongoose.isValidObjectId(value) && /^[a-f\d]{24}$/i.test(value), 'INVALID_ID');

/** Free text: trimmed, required unless .optional(), with a length cap. */
export const text = (max, { min = 1, required = 'FIELD_REQUIRED' } = {}) =>
  z.string({ error: required }).trim().min(min, required).max(max, 'TEXT_TOO_LONG');

/** Optional free text: '' and missing both become ''. */
export const optionalText = (max) =>
  z.string().trim().max(max, 'TEXT_TOO_LONG').optional().default('');

/** Money is whole rupees everywhere (no paise, no floats). */
export const rupees = z
  .number({ error: 'NUMBER_REQUIRED' })
  .int('NUMBER_WHOLE')
  .min(0, 'NUMBER_FROM')
  .max(10_000_000, 'NUMBER_TOO_HIGH');

/** Emails are stored lowercase so lookups and uniqueness are case-free. */
export const email = z
  .string({ error: 'EMAIL_REQUIRED' })
  .trim()
  .toLowerCase()
  .min(1, 'EMAIL_REQUIRED')
  .max(254, 'TEXT_TOO_LONG')
  .pipe(z.email('EMAIL_FORMAT'));

/** Indian mobile: 10 digits starting 6-9, stored without +91. */
export const phone = z
  .string()
  .trim()
  .transform((value) => value.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, 'PHONE_FORMAT'));

export const pincode = z
  .string()
  .trim()
  .regex(/^[1-9]\d{5}$/, 'PINCODE_FORMAT');

/**
 * A UPI / bank transaction number (UTR): for money the team sent by hand.
 * 6–40 letters, digits or dashes, upper-cased.
 */
export const utr = z
  .string({ error: 'UTR_REQUIRED' })
  .trim()
  .min(1, 'UTR_REQUIRED')
  .max(40, 'UTR_FORMAT')
  .regex(/^[A-Za-z0-9-]{6,40}$/, 'UTR_FORMAT')
  .transform((v) => v.toUpperCase());

/** ?page=&pageSize= on list endpoints. */
export const PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;
export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).catch(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).catch(PAGE_SIZE).default(PAGE_SIZE),
});

/**
 * A photo saved on a product, category or page: uploaded to our Cloudinary
 * folder (src/services/media). Anything else is refused, so no outside
 * image can be slipped onto the store.
 */
export const mediaImage = z
  .object({
    url: z.string().max(500),
    publicId: z.string().max(300),
    alt: optionalText(160),
    width: z.number().int().positive().max(20_000).optional(),
    height: z.number().int().positive().max(20_000).optional(),
  })
  .refine((image) => isOurMedia(image), 'PHOTO_NOT_UPLOADED');

/** A reel video uploaded to our Cloudinary folder. Length and size come from Cloudinary. */
export const mediaVideo = z
  .object({
    url: z.string().max(500),
    publicId: z.string().max(300),
    width: z.number().int().positive().max(20_000),
    height: z.number().int().positive().max(20_000),
    duration: z.number().min(0).max(36_000),
    size: z.number().int().min(0),
  })
  .refine((video) => isOurMedia(video), 'VIDEO_NOT_UPLOADED');
