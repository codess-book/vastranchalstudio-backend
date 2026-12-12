import { z } from 'zod';
import { ROLES } from '../../config/permissions.js';
import { email, objectId } from '../../utils/schemas.js';

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

/**
 * A new password: long rather than complicated (NIST guidance), so a phrase
 * like "blue saree for diwali" is fine and no symbol rules apply.
 */
const newPassword = z
  .string({ error: 'PASSWORD_REQUIRED' })
  .min(PASSWORD_MIN, 'PASSWORD_TOO_SHORT')
  .max(PASSWORD_MAX, 'PASSWORD_TOO_LONG');

const linkToken = (code) => z.string({ error: code }).trim().min(20, code).max(100, code);

export const loginBody = z.object({
  email,
  // Capped so a huge "password" can't be used to keep the server busy hashing.
  password: z.string({ error: 'PASSWORD_REQUIRED' }).min(1, 'PASSWORD_REQUIRED').max(PASSWORD_MAX),
  remember: z.boolean().optional().default(false),
});

export const forgotPasswordBody = z.object({ email });

export const resetPasswordBody = z.object({
  token: linkToken('RESET_LINK_INVALID'),
  password: newPassword,
});

export const inviteTokenBody = z.object({ token: linkToken('INVITE_LINK_INVALID') });

export const acceptInviteBody = z.object({
  token: linkToken('INVITE_LINK_INVALID'),
  password: newPassword,
});

const memberName = z
  .string({ error: 'MEMBER_NAME_REQUIRED' })
  .trim()
  .transform((value) => value.replace(/\s+/g, ' '))
  .pipe(z.string().min(2, 'MEMBER_NAME_REQUIRED').max(80, 'TEXT_TOO_LONG'));

const role = z.enum(ROLES, { error: 'ROLE_REQUIRED' });

export const inviteBody = z.object({ name: memberName, email, role });

export const memberParams = z.object({ id: objectId });

/** One change at a time: { role } or { status }. */
export const updateMemberBody = z
  .object({
    role: role.optional(),
    status: z.enum(['active', 'deactivated'], { error: 'INVALID_VALUE' }).optional(),
  })
  .refine((body) => (body.role === undefined) !== (body.status === undefined), 'INVALID_VALUE');
