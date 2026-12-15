import { OAuth2Client } from 'google-auth-library';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';

/**
 * "Continue with Google": the shop gets a signed ID token from Google's own
 * button and sends it here. We check Google's signature, that the token was
 * made for our client ID and that it has not expired (google-auth-library
 * fetches and caches Google's public keys). No secret is involved.
 */
let client;

export const googleEnabled = () => Boolean(env.google.clientId);

/** Resolves to { googleId, email, emailVerified, name }; throws GOOGLE_SIGN_IN_FAILED. */
export async function verifyGoogleCredential(credential) {
  if (!googleEnabled()) {
    throw new AppError(503, 'GOOGLE_SIGN_IN_OFF', 'Google sign-in is not set up');
  }
  client ??= new OAuth2Client();
  let payload;
  try {
    const ticket = await client.verifyIdToken({
      idToken: credential,
      audience: env.google.clientId,
    });
    payload = ticket.getPayload();
  } catch {
    payload = null;
  }
  if (!payload?.sub || !payload.email) {
    throw AppError.unauthorized('GOOGLE_SIGN_IN_FAILED', 'Google sign-in did not work');
  }
  return {
    googleId: payload.sub,
    email: payload.email.toLowerCase(),
    emailVerified: payload.email_verified === true,
    name: payload.name?.trim() || payload.email.split('@')[0],
  };
}
