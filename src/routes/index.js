import { Router } from 'express';
import { healthRouter } from '../modules/health/health.routes.js';

/**
 * Every v1 route is registered here, one line per module:
 *   router.use('/auth', authRouter);
 *   router.use('/products', productRouter);
 */
export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
