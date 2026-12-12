import { Router } from 'express';
import { adminRouter } from '../modules/admin/admin.routes.js';
import { healthRouter } from '../modules/health/health.routes.js';

/**
 * Every v1 route is registered here, one line per area:
 *   /health  uptime checks
 *   /admin   the admin website (team sign-in, then each section)
 */
export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/admin', adminRouter);
