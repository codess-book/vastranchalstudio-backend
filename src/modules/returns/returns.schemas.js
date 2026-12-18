import { z } from 'zod';
import { MAX_LINE_QUANTITY, MAX_ORDER_LINES } from '../../config/orders.js';
import {
  MAX_RETURN_PHOTOS,
  REJECT_MESSAGE_MAX,
  RETURN_COMMENT_MAX,
  RETURN_REASONS,
  RETURN_REJECT_REASONS,
  RETURN_STATUSES,
  UPI_PATTERN,
} from '../../config/returns.js';
import { objectId, optionalText, pageQuery, utr } from '../../utils/schemas.js';

/** Return requests. Messages are error codes, translated by the clients. */

export const returnParams = z.object({
  number: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^R\d{10}$/, 'RETURN_NOT_FOUND'),
});

const photo = z.object({
  url: z.string().max(500),
  publicId: z.string().max(300),
});

export const requestReturnBody = z.object({
  items: z
    .array(
      z.object({
        lineId: objectId,
        quantity: z
          .number({ error: 'QUANTITY_INVALID' })
          .int('QUANTITY_INVALID')
          .min(1, 'QUANTITY_INVALID')
          .max(MAX_LINE_QUANTITY, 'QUANTITY_INVALID'),
        reason: z.enum(RETURN_REASONS, { error: 'RETURN_REASON_REQUIRED' }),
      }),
      { error: 'RETURN_ITEMS_REQUIRED' },
    )
    .min(1, 'RETURN_ITEMS_REQUIRED')
    .max(MAX_ORDER_LINES, 'RETURN_ITEMS_REQUIRED'),
  comment: optionalText(RETURN_COMMENT_MAX),
  photos: z.array(photo).max(MAX_RETURN_PHOTOS, 'RETURN_PHOTOS_MAX').optional().default([]),
  upi: z
    .string()
    .trim()
    .max(320, 'UPI_FORMAT')
    .refine((v) => !v || UPI_PATTERN.test(v), 'UPI_FORMAT')
    .optional()
    .transform((v) => v || null),
});

export const returnListQuery = pageQuery.extend({
  status: z.enum(RETURN_STATUSES).optional().catch(undefined),
  q: z.string().trim().max(80).optional().catch(undefined),
});

export const completeBody = z.object({
  restock: z.boolean().optional().default(true),
  // The UPI transaction number (UTR): 12 digits, sometimes letters too.
  reference: z
    .string()
    .trim()
    .max(40, 'UTR_FORMAT')
    .refine((v) => !v || /^[A-Za-z0-9-]{6,40}$/.test(v), 'UTR_FORMAT')
    .optional()
    .transform((v) => v || null),
});

export const outsideRefundBody = z.object({ reference: utr });

export const rejectBody = z.object({
  reason: z.enum(RETURN_REJECT_REASONS, { error: 'REASON_REQUIRED' }),
  message: optionalText(REJECT_MESSAGE_MAX),
});
