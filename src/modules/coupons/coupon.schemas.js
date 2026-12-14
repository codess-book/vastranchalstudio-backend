import { z } from 'zod';
import { pageQuery } from '../../utils/schemas.js';
import { COUPON_TYPES } from './coupon.model.js';

/** A whole number, or empty for "none" (null) when not required. */
const whole = ({ min = 0, max = 10_00_000, required = true } = {}) =>
  z
    .union([z.number(), z.string().trim(), z.null()], { error: 'NUMBER_WHOLE' })
    .optional()
    .transform((v, ctx) => {
      if (v === null || v === undefined || v === '') {
        if (required) ctx.addIssue({ code: 'custom', message: 'NUMBER_REQUIRED' });
        return null;
      }
      const n = Number(v);
      if (!Number.isInteger(n)) {
        ctx.addIssue({ code: 'custom', message: 'NUMBER_WHOLE' });
        return z.NEVER;
      }
      if (n < min || n > max) {
        ctx.addIssue({
          code: 'custom',
          message: max < 10_00_000 ? 'NUMBER_BETWEEN' : 'NUMBER_FROM',
          params: { min, max },
        });
      }
      return n;
    });

const day = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'INVALID_VALUE'), z.literal(''), z.null()])
  .optional()
  .transform((v) => v || null);

const base = z.object({
  code: z
    .string({ error: 'COUPON_CODE_FORMAT' })
    .transform((v) => v.trim().toUpperCase().replace(/\s+/g, ''))
    .refine((v) => /^[A-Z0-9]{3,20}$/.test(v), { message: 'COUPON_CODE_FORMAT' }),
  type: z.enum(COUPON_TYPES, { error: 'COUPON_TYPE_REQUIRED' }),
  value: z.unknown().optional(),
  maxDiscount: z.unknown().optional(),
  minOrder: whole({ required: false }),
  startsOn: day,
  endsOn: day,
  usageLimit: whole({ min: 1, required: false }),
  oncePerCustomer: z.boolean().default(true),
  firstOrderOnly: z.boolean().default(false),
  showInBag: z.boolean().default(true),
  active: z.boolean().default(true),
});

const PERCENT = whole({ min: 1, max: 90 });
const RUPEES = whole({ min: 1, max: 1_00_000 });
const MAX_DISCOUNT = whole({ min: 1, required: false });

/** Value rules depend on the type, so they're checked once the type is known. */
export const couponBody = base.transform((c, ctx) => {
  const field = (schema, value, path) => {
    const r = schema.safeParse(value);
    if (!r.success) {
      for (const issue of r.error.issues) ctx.addIssue({ ...issue, path: [path] });
      return z.NEVER;
    }
    return r.data;
  };
  let value = 0;
  let maxDiscount = null;
  if (c.type === 'percent') {
    value = field(PERCENT, c.value, 'value');
    maxDiscount = field(MAX_DISCOUNT, c.maxDiscount, 'maxDiscount');
  } else if (c.type === 'flat') {
    value = field(RUPEES, c.value, 'value');
    // ₹500 off an order of ₹400 would make it free or less.
    if (c.minOrder && value >= c.minOrder) {
      ctx.addIssue({ code: 'custom', message: 'COUPON_DISCOUNT_TOO_BIG', path: ['value'] });
    }
  }
  if (c.startsOn && c.endsOn && c.endsOn < c.startsOn) {
    ctx.addIssue({ code: 'custom', message: 'END_BEFORE_START', path: ['endsOn'] });
  }
  return { ...c, value, maxDiscount, minOrder: c.minOrder ?? 0 };
});

export const COUPON_TABS = Object.freeze(['live', 'scheduled', 'ended']);

export const couponListQuery = pageQuery.extend({
  tab: z.enum(COUPON_TABS).optional().catch(undefined),
  q: z.string().trim().max(40).optional().default(''),
});
