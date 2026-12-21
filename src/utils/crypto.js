import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  scrypt as scryptCallback,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';
import { env } from '../config/env.js';

const scrypt = promisify(scryptCallback);

/**
 * Passwords are hashed with scrypt (built into Node, so no native module to
 * build on the server). Cost from the OWASP password storage guidance:
 * N=2^15, r=8, p=3, about 32 MB and a tenth of a second per check, which
 * makes guessing a leaked hash very slow. The cost is stored in each hash,
 * so it can be raised later without breaking existing passwords.
 */
const COST = { N: 2 ** 15, r: 8, p: 3 };
const KEY_LENGTH = 64;
const MAX_MEMORY = 64 * 1024 * 1024;

const derive = (password, salt, { N, r, p }) =>
  scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, { N, r, p, maxmem: MAX_MEMORY });

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await derive(password, salt, COST);
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join(
    '$',
  );
}

// Checked when there is no account (or no password yet), so a wrong email
// takes as long as a wrong password and timing reveals nothing.
let dummyHash;

export async function verifyPassword(password, stored) {
  const hash = stored || (dummyHash ??= await hashPassword('no account: same time either way'));
  const [scheme, N, r, p, salt, key] = hash.split('$');
  if (scheme !== 'scrypt' || !key) return false;
  const expected = Buffer.from(key, 'base64');
  const actual = await derive(String(password), Buffer.from(salt, 'base64'), {
    N: Number(N),
    r: Number(r),
    p: Number(p),
  });
  return Boolean(stored) && timingSafeEqual(actual, expected);
}

/** A secret for a cookie or an emailed link: 256 random bits. */
export const newToken = () => randomBytes(32).toString('base64url');

/** What is stored instead of the token itself. */
export const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');

/** A 6-digit code to type from an email. */
export const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

/**
 * What is stored instead of the code. Keyed with a server secret and tied to
 * its owner: a plain hash of six digits could be reversed by trying them all.
 */
export const hashCode = (code, ownerId) =>
  createHmac('sha256', env.jwt.accessSecret).update(`email-code:${ownerId}:${code}`).digest('hex');
