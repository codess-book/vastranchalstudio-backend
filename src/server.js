import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { createApp } from './app.js';
import { PAYMENT_SWEEP_MINUTES } from './config/orders.js';
import { startPaymentSweep } from './modules/payments/payment.service.js';
import { alertDeveloper } from './services/alerts.js';
import { startUploadCleanup } from './services/media/cleanup.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

let server;
let shuttingDown = false;

/**
 * Stops accepting requests, lets in-flight ones finish, closes the database,
 * then exits. Hosting platforms send SIGTERM on every deploy.
 */
async function shutdown(signal, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received, shutting down gracefully`);

  const forceExit = setTimeout(() => {
    logger.error('Graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  try {
    if (server) await new Promise((resolve) => server.close(resolve));
    await disconnectDatabase();
    logger.info('Shutdown complete');
    process.exit(exitCode);
  } catch (err) {
    logger.error({ err }, 'Error during shutdown');
    process.exit(1);
  }
}

async function start() {
  await connectDatabase();

  const app = createApp();
  server = app.listen(env.port, () => {
    logger.info(`API listening on http://localhost:${env.port}${env.apiPrefix} [${env.nodeEnv}]`);
  });
  startUploadCleanup();
  startPaymentSweep({ minutes: PAYMENT_SWEEP_MINUTES, isTest: env.isTest });
  server.on('error', (err) => {
    logger.fatal({ err }, 'HTTP server error');
    process.exit(1);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

/** Emails the developer about a crash, waiting 5 seconds at most, then goes on. */
function alertThen(err, next) {
  const wait = new Promise((resolve) => setTimeout(resolve, 5000));
  Promise.race([alertDeveloper('The server crashed and restarted', err), wait]).finally(next);
}

// A crash in unknown state is unsafe to continue from: log, then restart.
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  alertThen(reason, () => shutdown('unhandledRejection', 1));
});
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  alertThen(err, () => process.exit(1));
});

start().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('STARTUP FAILED:', err);
  setTimeout(() => process.exit(1), 1500);
});
