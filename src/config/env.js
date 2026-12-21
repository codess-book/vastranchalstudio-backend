import dotenv from 'dotenv';
import { z } from 'zod';

/**
 * Loads `.env` when the file exists (local development). On the hosting
 * platform there is no file: the same keys are injected as real environment
 * variables, so this code never needs to know which environment it runs in.
 */
// Tests set their own values (vitest.config.js), so a developer's .env never leaks in.
if (process.env.NODE_ENV !== 'test') dotenv.config({ quiet: true });

const csv = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.url()).min(1));

const optionalString = z
  .string()
  .trim()
  .optional()
  .transform((value) => value || undefined);

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(5000),
    API_PREFIX: z.string().startsWith('/').default('/api/v1'),

    MONGODB_URI: z
      .string()
      .regex(/^mongodb(\+srv)?:\/\//, 'must be a MongoDB connection string')
      // Without a name MongoDB silently writes to a database called "test".
      .refine(
        (uri) => /^mongodb(\+srv)?:\/\/[^/]+\/[^/?]+/.test(uri),
        'must name the database, e.g. mongodb://127.0.0.1:27017/vastranchal_dev?replicaSet=rs0',
      ),

    CLIENT_URL: z.url(),
    ADMIN_URL: z.url(),
    CORS_ORIGINS: csv,

    JWT_ACCESS_SECRET: z.string().min(64, 'must be at least 64 characters'),
    JWT_REFRESH_SECRET: z.string().min(64, 'must be at least 64 characters'),
    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),

    COOKIE_SECURE: z.stringbool().default(false),
    COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),

    CLOUDINARY_CLOUD_NAME: optionalString,
    CLOUDINARY_API_KEY: optionalString,
    CLOUDINARY_API_SECRET: optionalString,
    CLOUDINARY_FOLDER: z.string().default('vastranchal/dev'),

    // "Continue with Google" for shoppers. Public (not a secret); empty turns it off.
    GOOGLE_CLIENT_ID: optionalString,

    // Razorpay (online payments). Test keys (rzp_test_) until the store's own
    // account passes KYC; empty turns online payment off (COD only).
    RAZORPAY_KEY_ID: optionalString.pipe(
      z
        .string()
        .regex(/^rzp_(test|live)_\w+$/, 'must look like rzp_test_... or rzp_live_...')
        .optional(),
    ),
    RAZORPAY_KEY_SECRET: optionalString,
    // Made by us and typed into Razorpay → Webhooks; proves a webhook came from Razorpay.
    RAZORPAY_WEBHOOK_SECRET: optionalString,

    // console: printed in the terminal (development). memory: tests. brevo: real delivery.
    EMAIL_PROVIDER: z.enum(['console', 'memory', 'brevo']).default('console'),
    BREVO_API_KEY: optionalString,
    EMAIL_FROM: z.string().default('Vastranchal Studio <no-reply@vastranchalstudio.com>'),

    // Where "something broke on the live site" emails go (services/alerts.js). Empty = off.
    ALERT_EMAIL: optionalString.pipe(z.email().optional()),
    // Set by Render itself on its servers.
    RENDER: optionalString,

    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
  })
  .superRefine((cfg, ctx) => {
    const fail = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });

    if (cfg.JWT_ACCESS_SECRET === cfg.JWT_REFRESH_SECRET) {
      fail('JWT_REFRESH_SECRET', 'must differ from JWT_ACCESS_SECRET');
    }
    if (cfg.EMAIL_PROVIDER === 'brevo' && !cfg.BREVO_API_KEY) {
      fail('BREVO_API_KEY', 'is required when EMAIL_PROVIDER=brevo');
    }
    if (cfg.EMAIL_PROVIDER === 'brevo' && !/<[^>]+@[^>]+>/.test(cfg.EMAIL_FROM)) {
      fail('EMAIL_FROM', 'must look like: Vastranchal Studio <a-verified-sender@example.com>');
    }
    if (Boolean(cfg.RAZORPAY_KEY_ID) !== Boolean(cfg.RAZORPAY_KEY_SECRET)) {
      fail('RAZORPAY_KEY_SECRET', 'set both RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET, or neither');
    }
    if (cfg.COOKIE_SAME_SITE === 'none' && !cfg.COOKIE_SECURE) {
      fail('COOKIE_SECURE', 'must be true when COOKIE_SAME_SITE=none');
    }

    if (cfg.NODE_ENV === 'production') {
      if (!cfg.COOKIE_SECURE) fail('COOKIE_SECURE', 'must be true in production');
      if (!cfg.MONGODB_URI.startsWith('mongodb+srv://')) {
        fail('MONGODB_URI', 'production must use the MongoDB Atlas (mongodb+srv://) URI');
      }
      for (const key of ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']) {
        if (!cfg[key]) fail(key, 'is required in production');
      }
      if (['console', 'memory'].includes(cfg.EMAIL_PROVIDER)) {
        fail('EMAIL_PROVIDER', 'production needs a real email provider (invites, password resets)');
      }
      // Without it a payment whose browser closed mid-way is only found by the sweep.
      if (cfg.RAZORPAY_KEY_ID && !cfg.RAZORPAY_WEBHOOK_SECRET) {
        fail('RAZORPAY_WEBHOOK_SECRET', 'is required in production when Razorpay is on');
      }
      for (const key of ['CLIENT_URL', 'ADMIN_URL']) {
        if (!cfg[key].startsWith('https://')) fail(key, 'must use https in production');
      }
    }
  });

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  // The logger depends on this config, so report with console and stop.
  const issues = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
    .join('\n');
  // eslint-disable-next-line no-console
  console.error(`\nInvalid environment configuration:\n${issues}\n`);
  setTimeout(() => process.exit(1), 1500);
}

const cfg = parsed.data;

export const env = Object.freeze({
  nodeEnv: cfg.NODE_ENV,
  isProd: cfg.NODE_ENV === 'production',
  isDev: cfg.NODE_ENV === 'development',
  isTest: cfg.NODE_ENV === 'test',
  port: cfg.PORT,
  apiPrefix: cfg.API_PREFIX,

  mongoUri: cfg.MONGODB_URI,

  clientUrl: cfg.CLIENT_URL,
  adminUrl: cfg.ADMIN_URL,
  corsOrigins: cfg.CORS_ORIGINS,

  jwt: Object.freeze({
    accessSecret: cfg.JWT_ACCESS_SECRET,
    refreshSecret: cfg.JWT_REFRESH_SECRET,
    accessExpiresIn: cfg.JWT_ACCESS_EXPIRES_IN,
    refreshExpiresIn: cfg.JWT_REFRESH_EXPIRES_IN,
  }),

  cookie: Object.freeze({
    secure: cfg.COOKIE_SECURE,
    sameSite: cfg.COOKIE_SAME_SITE,
  }),

  cloudinary: Object.freeze({
    cloudName: cfg.CLOUDINARY_CLOUD_NAME,
    apiKey: cfg.CLOUDINARY_API_KEY,
    apiSecret: cfg.CLOUDINARY_API_SECRET,
    folder: cfg.CLOUDINARY_FOLDER,
    isConfigured: Boolean(
      cfg.CLOUDINARY_CLOUD_NAME && cfg.CLOUDINARY_API_KEY && cfg.CLOUDINARY_API_SECRET,
    ),
  }),

  google: Object.freeze({ clientId: cfg.GOOGLE_CLIENT_ID }),

  razorpay: Object.freeze({
    keyId: cfg.RAZORPAY_KEY_ID,
    keySecret: cfg.RAZORPAY_KEY_SECRET,
    webhookSecret: cfg.RAZORPAY_WEBHOOK_SECRET,
    isConfigured: Boolean(cfg.RAZORPAY_KEY_ID && cfg.RAZORPAY_KEY_SECRET),
    isLive: Boolean(cfg.RAZORPAY_KEY_ID?.startsWith('rzp_live_')),
  }),

  email: Object.freeze({
    provider: cfg.EMAIL_PROVIDER,
    from: cfg.EMAIL_FROM,
    brevoApiKey: cfg.BREVO_API_KEY,
  }),

  alertEmail: cfg.ALERT_EMAIL,
  behindCloudflare: cfg.RENDER === 'true',
  logLevel: cfg.LOG_LEVEL,
});
