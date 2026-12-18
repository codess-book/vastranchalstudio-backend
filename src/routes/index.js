import { Router } from 'express';
import { accountRouter } from '../modules/account/account.routes.js';
import { adminRouter } from '../modules/admin/admin.routes.js';
import { healthRouter } from '../modules/health/health.routes.js';
import { storeRouter } from '../modules/store/store.routes.js';
import { storeMessagesRouter } from '../modules/support/support.routes.js';

/**
 * Every v1 route is registered here, one line per area:
 *   /health  uptime checks
 *   /store   the shop website (public); /store/messages is the Contact page
 *   /account a shopper's account (sign-up, sign-in, addresses, wishlist)
 *   /admin   the admin website (team sign-in, then each section)
 */
export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/store/messages', storeMessagesRouter);
apiRouter.use('/store', storeRouter);
apiRouter.use('/account', accountRouter);
apiRouter.use('/admin', adminRouter);
