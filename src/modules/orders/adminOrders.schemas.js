import { z } from 'zod';
import {
  MAX_BULK_ORDERS,
  NOTE_MAX_LENGTH,
  ORDER_FLOW,
  PAYMENT_METHODS,
  PARCEL_BACK_REASONS,
  STORE_CANCEL_REASONS,
} from '../../config/orders.js';
import { objectId, optionalText, pageQuery, text, utr } from '../../utils/schemas.js';

/** Admin order requests. Messages are error codes, shown in the admin's language. */

const TABS = ['placed', 'confirmed', 'packed', 'transit', 'delivered', 'cancelled', ''];

/** Bad filters fall back to the defaults instead of failing the page. */
export const orderListQuery = pageQuery.extend({
  status: z.enum(TABS).catch('placed').default('placed'),
  q: z.string().trim().max(80).catch('').default(''),
  payment: z.enum(PAYMENT_METHODS).optional().catch(undefined),
  days: z.coerce.number().int().min(1).max(365).optional().catch(undefined),
});

export const orderParams = z.object({ id: objectId });

/** Steps the team moves an order into ('placed' is where every order starts). */
const step = z.enum(ORDER_FLOW.slice(1), { error: 'ORDER_STEP_INVALID' });

/** Letters, digits, spaces and dashes: what couriers print on their labels. */
const trackingId = z
  .string()
  .trim()
  .min(4, 'TRACKING_INVALID')
  .max(40, 'TRACKING_INVALID')
  .regex(/^[A-Za-z0-9][A-Za-z0-9 -]*$/, 'TRACKING_INVALID')
  .transform((v) => v.replace(/\s+/g, ' ').toUpperCase());

export const advanceBody = z.object({
  to: step,
  courier: text(40, { required: 'COURIER_REQUIRED' }).optional(),
  trackingId: trackingId.optional(),
});

export const bulkAdvanceBody = z.object({
  ids: z
    .array(objectId, { error: 'ORDERS_REQUIRED' })
    .min(1, 'ORDERS_REQUIRED')
    .max(MAX_BULK_ORDERS, 'ORDERS_TOO_MANY'),
  to: step,
});

export const adminCancelBody = z.object({
  reason: z.enum([...STORE_CANCEL_REASONS, ...PARCEL_BACK_REASONS], {
    error: 'CANCEL_REASON_REQUIRED',
  }),
  note: optionalText(300),
  restock: z.boolean().default(true),
});

export const outsideRefundBody = z.object({ reference: utr });

export const noteBody = z.object({
  text: text(NOTE_MAX_LENGTH, { required: 'NOTE_EMPTY' }),
});
