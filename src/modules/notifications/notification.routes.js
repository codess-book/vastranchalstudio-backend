import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middlewares/validate.js';
import { objectId } from '../../utils/schemas.js';
import { sendSuccess } from '../../utils/response.js';
import { dismiss, listNotifications, markRead } from './notification.service.js';

/**
 * /admin/notifications: any signed-in team member; each sees only the kinds
 * their role may handle (filtered in the service).
 */
export const notificationRouter = Router();

notificationRouter.get('/', async (req, res) => {
  sendSuccess(res, { data: await listNotifications(req) });
});

const readBody = z.object({ ids: z.array(objectId).max(100).optional() });

notificationRouter.post('/read', validate({ body: readBody }), async (req, res) => {
  sendSuccess(res, { data: await markRead(req, req.body) });
});

notificationRouter.post('/dismiss', validate({ body: readBody }), async (req, res) => {
  sendSuccess(res, { data: await dismiss(req, req.body) });
});
