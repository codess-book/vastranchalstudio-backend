import { z } from 'zod';
import { INDIAN_STATES, SETTINGS_SECTIONS } from '../../config/settings.js';
import { optionalText, text } from '../../utils/schemas.js';

/**
 * One schema per settings section, as the admin's Settings page sends it.
 * Messages are error codes the admin translates.
 */

/** A whole number from min to max, with both in the message. */
const between = (min, max) =>
  z
    .union([z.number(), z.string().trim()], { error: 'NUMBER_WHOLE' })
    .transform((v, ctx) => {
      const n = typeof v === 'number' ? v : v === '' ? NaN : Number(v);
      if (!Number.isInteger(n)) {
        ctx.addIssue({ code: 'custom', message: 'NUMBER_WHOLE' });
        return z.NEVER;
      }
      return n;
    })
    .refine((n) => n >= min && n <= max, { message: 'NUMBER_BETWEEN', params: { min, max } });

/** "+91 91311 98203" → "9131198203". */
const mobile = (required = true) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, ''))
    .refine((v) => (!required && !v) || /^[6-9]\d{9}$/.test(v), { message: 'PHONE_FORMAT' });

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'TEXT_TOO_LONG')
  .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), { message: 'EMAIL_FORMAT' })
  .default('');

/** "3–7", "3-7", "3 to 7" or "5": days shown to shoppers. */
const dayRange = z
  .string()
  .trim()
  .transform((v) => v.replace(/\s*(-|to|–)\s*/, '–'))
  .refine((v) => /^\d{1,2}(–\d{1,2})?$/.test(v), { message: 'DAYS_FORMAT' })
  .refine(
    (v) => {
      const [a, b] = v.split('–').map(Number);
      return b === undefined || b >= a;
    },
    { message: 'DAYS_ORDER' },
  );

const store = z.object({
  name: text(60, { required: 'STORE_NAME_REQUIRED' }),
  website: z
    .string()
    .trim()
    .max(80, 'TEXT_TOO_LONG')
    .transform((v) =>
      v
        .replace(/^https?:\/\//, '')
        .replace(/\/+$/, '')
        .toLowerCase(),
    )
    .refine((v) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v), { message: 'WEBSITE_FORMAT' }),
  phone: mobile(),
  whatsapp: mobile(),
  email,
  instagram: z
    .string()
    .trim()
    .max(120, 'TEXT_TOO_LONG')
    .transform((v) =>
      v
        .replace(/^https?:\/\/(www\.)?instagram\.com\//, '')
        .replace(/^@/, '')
        .replace(/\/.*$/, ''),
    )
    .refine((v) => !v || /^[a-zA-Z0-9._]{1,30}$/.test(v), { message: 'INSTAGRAM_HANDLE' })
    .default(''),
  supportHours: optionalText(60),
});

const legal = z
  .object({
    businessName: text(100, { required: 'BUSINESS_NAME_REQUIRED' }),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .refine((v) => !v || /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v), {
        message: 'GSTIN_FORMAT',
      })
      .default(''),
    address: z.object({
      line1: optionalText(100),
      line2: optionalText(100),
      city: optionalText(50),
      state: z
        .union([z.enum(INDIAN_STATES), z.literal('')], { error: 'STATE_REQUIRED' })
        .default(''),
      pincode: z
        .string()
        .trim()
        .refine((v) => !v || /^[1-9]\d{5}$/.test(v), { message: 'PINCODE_FORMAT' })
        .default(''),
    }),
    grievanceName: optionalText(60),
    grievanceEmail: email,
  })
  .superRefine(({ address }, ctx) => {
    // Optional, but once started every part of the address is needed.
    if (!Object.values(address).some(Boolean)) return;
    const need = [
      ['line1', 'ADDRESS_LINE_REQUIRED'],
      ['city', 'CITY_REQUIRED'],
      ['state', 'STATE_REQUIRED'],
      ['pincode', 'PINCODE_REQUIRED'],
    ];
    for (const [key, message] of need) {
      if (!address[key]) ctx.addIssue({ code: 'custom', message, path: ['address', key] });
    }
  });

const shipping = z.object({
  freeShippingMin: between(0, 100_000),
  shippingFee: between(0, 1000),
  codEnabled: z.boolean(),
  codFee: between(0, 500),
  codLimit: between(500, 100_000),
  dispatchHours: between(1, 168),
  deliveryDays: dayRange,
});

const returns = z.object({
  returnDays: between(1, 30),
  exchanges: z.boolean(),
  refundDays: dayRange,
});

const topBar = z.object({
  messages: z
    .array(z.string().trim().min(1, 'TOPBAR_MESSAGE_EMPTY').max(60, 'TEXT_TOO_LONG'))
    .min(1, 'TOPBAR_MESSAGE_REQUIRED')
    .max(4, 'TOPBAR_MESSAGES_MAX'),
});

const customers = z.object({ topSpend: between(1000, 10_00_000) });

const pricing = z.object({
  gatewayPercent: z
    .union([z.number(), z.string().trim()], { error: 'NUMBER_REQUIRED' })
    .transform((v) => (typeof v === 'number' ? v : v === '' ? NaN : Number(v)))
    .pipe(
      z
        .number({ error: 'NUMBER_REQUIRED' })
        .min(0, 'NUMBER_FROM')
        .max(10, 'NUMBER_TOO_HIGH')
        .transform((n) => Math.round(n * 100) / 100),
    ),
  shipCost: between(0, 1000),
  packCost: between(0, 1000),
  roundTo: z.enum(['99', '49', 'none'], { error: 'INVALID_VALUE' }),
});

export const SECTION_SCHEMAS = Object.freeze({
  store,
  legal,
  shipping,
  returns,
  topBar,
  customers,
  pricing,
});

export const sectionParams = z.object({ section: z.string().max(40) });

// Every section has a schema, and only those.
if (Object.keys(SECTION_SCHEMAS).join() !== SETTINGS_SECTIONS.join()) {
  throw new Error('settings.schemas.js and DEFAULT_SETTINGS list different sections');
}
