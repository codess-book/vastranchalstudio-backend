import { randomUUID } from 'node:crypto';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { clientIp } from './middlewares/clientIp.js';
import { errorHandler } from './middlewares/errorHandler.js';
import { notFound } from './middlewares/notFound.js';
import { apiLimiter } from './middlewares/rateLimiter.js';
import { paymentsRouter, WEBHOOK_PATH } from './modules/payments/payments.routes.js';
import { apiRouter } from './routes/index.js';
import { AppError } from './utils/AppError.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  // Behind the hosting platform's proxy: needed for real client IPs (rate
  // limiting) and for secure cookies over the proxy's HTTPS.
  if (env.isProd) app.set('trust proxy', 1);
  if (env.behindCloudflare) app.use(clientIp);

  // Request id + structured request logs. Health checks are not logged.
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = req.headers['x-request-id'] || randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url.startsWith(`${env.apiPrefix}/health`) },
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        // No Origin header: server-to-server calls, health checks, webhooks.
        if (!origin || env.corsOrigins.includes(origin)) return callback(null, true);
        return callback(
          AppError.forbidden('ORIGIN_NOT_ALLOWED', `Origin ${origin} is not allowed`),
        );
      },
      credentials: true,
    }),
  );
  app.use(compression());
  const webhookUrl = `${env.apiPrefix}${WEBHOOK_PATH}`;
  app.use(
    express.json({
      limit: '100kb',
      // Webhook signatures are over the exact bytes sent, so keep them for that route.
      verify: (req, _res, buf) => {
        if (req.originalUrl === webhookUrl) req.rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(cookieParser());

  // Razorpay's server: not a browser, so no rate limit per address or cookies.
  app.use(`${env.apiPrefix}/payments`, paymentsRouter);
  app.use(env.apiPrefix, apiLimiter, apiRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
