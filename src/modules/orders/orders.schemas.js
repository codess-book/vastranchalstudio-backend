import { z } from 'zod';
import {
  MAX_LINE_QUANTITY,
  MAX_ORDER_LINES,
  PAYMENT_METHODS,
  SHOPPER_CANCEL_REASONS,
} from '../../config/orders.js';
import { objectId, optionalText, pageQuery, phone, rupees } from '../../utils/schemas.js';

/**
 * Checkout requests. The browser only says what was chosen; prices come
 * from the database (pricing.service.js). Messages are error codes.
 */

const bagItem = z.object({
  slug: z.string().trim().min(1).max(80),
  size: z.string().trim().min(1).max(20),
  // Any text: a colour the product no longer has comes back as 'unavailable'.
  color: z.string().trim().max(40).nullish(),
  quantity: z
    .number({ error: 'QUANTITY_INVALID' })
    .int('QUANTITY_INVALID')
    .min(1, 'QUANTITY_INVALID')
    .max(MAX_LINE_QUANTITY, 'QUANTITY_MAX'),
});

const couponCode = z
  .string()
  .trim()
  .max(30, 'COUPON_INVALID')
  .transform((v) => v.toUpperCase())
  .optional()
  .transform((v) => v || undefined);

const items = z
  .array(bagItem, { error: 'BAG_EMPTY' })
  .min(1, 'BAG_EMPTY')
  .max(MAX_ORDER_LINES, 'BAG_TOO_MANY_LINES');

export const quoteBody = z.object({ items, couponCode });

export const placeOrderBody = z.object({
  items,
  couponCode,
  addressId: objectId,
  paymentMethod: z.enum(PAYMENT_METHODS, { error: 'PAYMENT_METHOD_REQUIRED' }),
  // The total the shopper saw; the order is refused if it no longer matches.
  expectedTotal: rupees,
});

/**
 * One key per checkout attempt (a UUID made by the browser), sent as the
 * Idempotency-Key header: a repeat returns the order already made.
 */
export const idempotencyKey = z
  .string()
  .regex(/^[\w-]{16,100}$/, 'IDEMPOTENCY_KEY_INVALID')
  .optional();

/** "VS2612154831" (any case, with or without #, spaces). */
const orderNumber = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s#]/g, '').toUpperCase())
  .pipe(z.string().regex(/^VS\d{10}$/, 'ORDER_NUMBER_FORMAT'));

export const orderParams = z.object({ number: orderNumber });

export const myOrdersQuery = pageQuery;

export const cancelBody = z.object({
  reason: z.enum(SHOPPER_CANCEL_REASONS, { error: 'CANCEL_REASON_REQUIRED' }),
  note: optionalText(300),
});

export const trackBody = z.object({ number: orderNumber, phone });

/** Razorpay checkout's answer, as the browser got it (checked by signature). */
export const verifyPaymentBody = z.object({
  paymentId: z.string().regex(/^pay_[A-Za-z0-9]{6,40}$/, 'PAYMENT_NOT_VERIFIED'),
  gatewayOrderId: z.string().regex(/^order_[A-Za-z0-9]{6,40}$/, 'PAYMENT_NOT_VERIFIED'),
  signature: z.string().regex(/^[a-f0-9]{64}$/, 'PAYMENT_NOT_VERIFIED'),
});
