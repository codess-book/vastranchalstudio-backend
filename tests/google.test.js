import { describe, expect, it } from 'vitest';
import { verifyGoogleCredential } from '../src/services/google/index.js';

describe('Google ID token check', () => {
  it('refuses a token Google did not sign', async () => {
    // Not a real token, so it fails before any key is needed.
    await expect(verifyGoogleCredential('not.a.token')).rejects.toMatchObject({
      statusCode: 401,
      code: 'GOOGLE_SIGN_IN_FAILED',
    });
  });
});
