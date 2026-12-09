import { Router } from 'express';
import { isDatabaseReady } from '../../config/db.js';
import { env } from '../../config/env.js';

export const healthRouter = Router();

/**
 * Used by the hosting platform and uptime monitors.
 * Returns 503 when the database is down so the platform can restart or
 * stop routing traffic to this instance.
 */
healthRouter.get('/', (_req, res) => {
  const dbReady = isDatabaseReady();
  res.status(dbReady ? 200 : 503).json({
    success: dbReady,
    data: {
      status: dbReady ? 'ok' : 'degraded',
      environment: env.nodeEnv,
      uptimeSeconds: Math.round(process.uptime()),
      database: dbReady ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
    },
  });
});
