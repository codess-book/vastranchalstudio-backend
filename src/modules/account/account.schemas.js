import { z } from 'zod';
import { INDIAN_STATES } from '../../config/settings.js';
import { email, objectId, phone, pincode, text } from '../../utils/schemas.js';
import { ADDRESS_TYPES, GENDERS, MAX_WISHLIST } from './customer.model.js';

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/**
 * A new password: long rather than complicated (NIST guidance), so no
 * "one number, one symbol" rules. Shorter than the team's 10, because
 * a shopper account holds less.
 */
const newPassword = z
  .string({ error: 'PASSWORD_REQUIRED' })
  .min(PASSWORD_MIN, 'PASSWORD_TOO_SHORT')
  .max(PASSWORD_MAX, 'PASSWORD_TOO_LONG');

// Capped so a huge "password" can't be used to keep the server busy hashing.
const typedPassword = z
  .string({ error: 'PASSWORD_REQUIRED' })
  .min(1, 'PASSWORD_REQUIRED')
  .max(PASSWORD_MAX, 'PASSWORD_TOO_LONG');

const name = z
  .string({ error: 'NAME_REQUIRED' })
  .trim()
  .transform((value) => value.replace(/\s+/g, ' '))
  .pipe(z.string().min(2, 'NAME_REQUIRED').max(60, 'TEXT_TOO_LONG'));

/** An optional phone: '' means none. */
const optionalPhone = z.union([z.literal(''), phone]);

/** YYYY-MM-DD, a real date in the past (after 1900). */
const birthday = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'DATE_FORMAT')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return (
      !Number.isNaN(date.getTime()) &&
      date.toISOString().startsWith(value) &&
      date.getUTCFullYear() >= 1900 &&
      date.getTime() < Date.now()
    );
  }, 'DATE_FORMAT');

export const registerBody = z.object({
  name,
  email,
  password: newPassword,
  phone: optionalPhone.optional().default(''),
});

export const loginBody = z.object({ email, password: typedPassword });

/** The ID token from Google's button (a JWT, a few hundred characters to ~2 KB). */
export const googleBody = z.object({
  credential: z
    .string({ error: 'GOOGLE_SIGN_IN_FAILED' })
    .trim()
    .min(20, 'GOOGLE_SIGN_IN_FAILED')
    .max(4096, 'GOOGLE_SIGN_IN_FAILED'),
});

export const verifyEmailBody = z.object({
  token: z
    .string({ error: 'VERIFY_LINK_INVALID' })
    .trim()
    .min(20, 'VERIFY_LINK_INVALID')
    .max(100, 'VERIFY_LINK_INVALID'),
});

export const verifyCodeBody = z.object({
  code: z
    .string({ error: 'VERIFY_CODE_WRONG' })
    .trim()
    .regex(/^\d{6}$/, 'VERIFY_CODE_WRONG'),
});

export const forgotPasswordBody = z.object({ email });

export const resetPasswordBody = z.object({
  token: z
    .string({ error: 'RESET_LINK_INVALID' })
    .trim()
    .min(20, 'RESET_LINK_INVALID')
    .max(100, 'RESET_LINK_INVALID'),
  password: newPassword,
});

/** Only the fields sent change; '' (or null for gender) clears an optional one. */
export const profileBody = z
  .object({
    name: name.optional(),
    phone: optionalPhone.optional(),
    gender: z.enum(GENDERS, { error: 'INVALID_VALUE' }).nullable().optional(),
    birthday: z.union([z.literal(''), birthday]).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'NOTHING_TO_CHANGE');

/** current is needed when the account already has a password. */
export const deleteAccountBody = z.object({
  password: typedPassword.optional(),
  confirm: z.string().trim().max(20).optional(),
});

export const changePasswordBody = z.object({
  current: typedPassword.optional(),
  password: newPassword,
});

/** The shop's address form (features/checkout/addresses.js), checked again here. */
export const addressBody = z.object({
  name,
  phone,
  email: z
    .union([z.literal(''), email])
    .optional()
    .default(''),
  pincode,
  line1: text(120, { min: 3, required: 'ADDRESS_LINE1_REQUIRED' }),
  line2: text(120, { min: 3, required: 'ADDRESS_LINE2_REQUIRED' }),
  landmark: z.string().trim().max(80, 'TEXT_TOO_LONG').optional().default(''),
  city: text(60, { min: 2, required: 'CITY_REQUIRED' }),
  state: z.enum(INDIAN_STATES, { error: 'STATE_REQUIRED' }),
  type: z.enum(ADDRESS_TYPES, { error: 'INVALID_VALUE' }).optional().default('home'),
  isDefault: z.boolean().optional().default(false),
});

export const addressParams = z.object({ id: objectId });

const slug = z.string().trim().min(1).max(80);
export const slugParams = z.object({ slug });

/** The wishlist kept on the phone before signing in, newest first. */
export const mergeWishlistBody = z.object({
  slugs: z.array(slug).max(MAX_WISHLIST, 'WISHLIST_FULL'),
});
