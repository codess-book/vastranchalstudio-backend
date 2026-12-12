import { z } from 'zod';
import { BADGES, COLORS, MAX_PRODUCT_PHOTOS, PRODUCT_STATUSES } from '../../config/catalog.js';
import { mediaImage, objectId, pageQuery } from '../../utils/schemas.js';

/** The same rules as the admin's productSchema, checked again here. */
const money = (required) =>
  z
    .number({ error: required })
    .int('PRICE_WHOLE')
    .min(1, 'PRICE_MIN')
    .max(1_000_000, 'PRICE_TOO_HIGH');

const stock = z
  .number({ error: 'STOCK_REQUIRED' })
  .int('STOCK_WHOLE')
  .min(0, 'STOCK_NEGATIVE')
  .max(9999, 'NUMBER_TOO_HIGH');

export const LIVE_MIN_DESCRIPTION = 20;

/** What a live product needs; drafts may be half done. */
export function liveProblems(product) {
  const problems = [];
  if (product.images.length === 0) problems.push(['images', 'LIVE_NEEDS_PHOTO']);
  if (product.description.trim().length < LIVE_MIN_DESCRIPTION) {
    problems.push(['description', 'LIVE_NEEDS_DESCRIPTION']);
  }
  return problems;
}

export const productBody = z
  .object({
    name: z
      .string({ error: 'PRODUCT_NAME_SHORT' })
      .trim()
      .min(3, 'PRODUCT_NAME_SHORT')
      .max(120, 'TEXT_TOO_LONG'),
    slug: z
      .string()
      .trim()
      .max(80, 'TEXT_TOO_LONG')
      .regex(/^[a-z0-9-]*$/, 'SLUG_FORMAT')
      .default(''),
    category: z.string({ error: 'CATEGORY_REQUIRED' }).min(1, 'CATEGORY_REQUIRED').max(80),
    status: z.enum(PRODUCT_STATUSES, { error: 'INVALID_VALUE' }),
    images: z.array(mediaImage).max(MAX_PRODUCT_PHOTOS, 'PHOTOS_MAX'),
    price: money('SELLING_PRICE_REQUIRED'),
    mrp: money('MRP_REQUIRED'),
    sizes: z
      .array(
        z.object({
          size: z
            .string({ error: 'SIZE_NAME_REQUIRED' })
            .trim()
            .min(1, 'SIZE_NAME_REQUIRED')
            .max(20, 'TEXT_TOO_LONG'),
          stock,
        }),
      )
      .min(1, 'SIZES_REQUIRED')
      .max(20),
    colors: z
      .array(z.enum(COLORS, { error: 'INVALID_VALUE' }))
      .max(COLORS.length)
      .default([]),
    badge: z.enum(BADGES, { error: 'INVALID_VALUE' }).default(''),
    bestseller: z.boolean().default(false),
    description: z.string().trim().max(2000, 'TEXT_TOO_LONG').default(''),
    specs: z
      .array(
        z.object({
          label: z.string().trim().min(1, 'SPEC_LABEL_REQUIRED').max(40, 'TEXT_TOO_LONG'),
          value: z.string().trim().min(1, 'SPEC_VALUE_REQUIRED').max(200, 'TEXT_TOO_LONG'),
        }),
      )
      .max(20)
      .default([]),
  })
  .superRefine((data, ctx) => {
    const issue = (path, message, params) =>
      ctx.addIssue({ code: 'custom', path, message, ...(params && { params }) });
    if (data.mrp < data.price) issue(['mrp'], 'MRP_BELOW_PRICE');
    const seen = new Set();
    data.sizes.forEach((s, i) => {
      const key = s.size.toLowerCase();
      if (seen.has(key)) issue(['sizes', i, 'size'], 'SIZE_TWICE');
      seen.add(key);
    });
    if (data.status === 'active') {
      for (const [field, code] of liveProblems(data)) issue([field], code);
    }
  });

export const productParams = z.object({ id: objectId });

export const productListQuery = pageQuery.extend({
  q: z.string().trim().max(100).catch('').default(''),
  category: z.string().max(80).catch('').default(''),
  status: z
    .enum(['', ...PRODUCT_STATUSES])
    .catch('')
    .default(''),
  stock: z.enum(['', 'low', 'out']).catch('').default(''),
});

export const statusBody = z.object({
  status: z.enum(PRODUCT_STATUSES, { error: 'INVALID_VALUE' }),
});

export const sizeStockBody = z.object({
  size: z.string().trim().min(1).max(20),
  stock: z
    .number({ error: 'STOCK_NUMBER' })
    .int('STOCK_NUMBER')
    .min(0, 'STOCK_NUMBER')
    .max(9999, 'STOCK_NUMBER'),
});

export const stockListQuery = pageQuery.extend({
  tab: z.enum(['waiting', 'low', 'out']).catch('waiting').default('waiting'),
});

export const notifyBody = z.object({ productId: objectId, size: z.string().trim().min(1).max(20) });
