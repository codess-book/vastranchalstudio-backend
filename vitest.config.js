import { defineConfig } from 'vitest/config';

/**
 * Tests run against a throwaway in-memory MongoDB replica set (so
 * transactions work exactly as in production), started once for the whole
 * run. Every test file gets its own database, emptied after each test.
 * The values below replace .env, which tests never read.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    globalSetup: ['tests/setup/globalSetup.js'],
    setupFiles: ['tests/setup/database.js'],
    pool: 'forks',
    testTimeout: 15_000,
    // The first run downloads the MongoDB binary.
    hookTimeout: 180_000,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      API_PREFIX: '/api/v1',
      CLIENT_URL: 'http://localhost:5173',
      ADMIN_URL: 'http://localhost:5174',
      CORS_ORIGINS: 'http://localhost:5173,http://localhost:5174',
      JWT_ACCESS_SECRET: 'test-access-secret-'.padEnd(64, 'a'),
      JWT_REFRESH_SECRET: 'test-refresh-secret-'.padEnd(64, 'b'),
      EMAIL_PROVIDER: 'memory',
      GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com',
      // Fake account: tests never call Cloudinary (uploads are signed locally, deletes are stubbed).
      CLOUDINARY_CLOUD_NAME: 'test-cloud',
      CLOUDINARY_API_KEY: '123456789',
      CLOUDINARY_API_SECRET: 'test-secret',
      CLOUDINARY_FOLDER: 'vastranchal/test',
      // Fake keys: tests answer Razorpay's API themselves (tests/helpers/razorpay.js).
      RAZORPAY_KEY_ID: 'rzp_test_FakeKey1234',
      RAZORPAY_KEY_SECRET: 'fake-razorpay-secret',
      RAZORPAY_WEBHOOK_SECRET: 'fake-webhook-secret',
    },
  },
});
