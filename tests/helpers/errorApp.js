import express from 'express';
import { logger } from '../../src/config/logger.js';
import { errorHandler } from '../../src/middlewares/errorHandler.js';

/**
 * A tiny app with the real error handler, for testing how errors and
 * middlewares answer. mount(app) adds the routes under test.
 */
export function errorApp(mount) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.id = 'test-request';
    req.log = logger;
    next();
  });
  mount(app);
  app.use(errorHandler);
  return app;
}
