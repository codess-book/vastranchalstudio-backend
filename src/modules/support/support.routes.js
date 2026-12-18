import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../../config/permissions.js';
import { storeFormLimiter } from '../../middlewares/rateLimiter.js';
import { loadCustomer } from '../../middlewares/requireCustomer.js';
import { requirePermission } from '../../middlewares/requirePermission.js';
import { shopOrigin } from '../../middlewares/shopOrigin.js';
import { validate } from '../../middlewares/validate.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import { email, pageQuery, phone, text } from '../../utils/schemas.js';
import { MESSAGE_STATUSES, MESSAGE_TOPICS } from './message.model.js';
import * as support from './support.service.js';

const messageBody = z.object({
  name: text(60, { required: 'NAME_REQUIRED' }),
  phone,
  email: z
    .union([z.literal(''), email])
    .optional()
    .default(''),
  orderNumber: z.string().trim().toUpperCase().max(20, 'TEXT_TOO_LONG').optional().default(''),
  topic: z.enum(MESSAGE_TOPICS, { error: 'TOPIC_REQUIRED' }),
  message: text(1000, { min: 10, required: 'MESSAGE_TOO_SHORT' }),
  // A field people never see: bots fill it in.
  website: z.string().max(200).optional().default(''),
});

/** POST /store/messages: the Contact page (signed in or not, from the shop only). */
export const storeMessagesRouter = Router();
storeMessagesRouter.post(
  '/',
  storeFormLimiter,
  shopOrigin,
  loadCustomer,
  validate({ body: messageBody }),
  async (req, res) => {
    sendCreated(res, await support.sendMessage(req, req.body));
  },
);

/** /admin/messages: the team's inbox, for people who handle customers. */
export const adminMessagesRouter = Router();
adminMessagesRouter.use(requirePermission(PERMISSIONS.CUSTOMERS));

const byNumber = validate({
  params: z.object({
    number: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^T\d{10}$/, 'MESSAGE_NOT_FOUND'),
  }),
});

adminMessagesRouter.get(
  '/',
  validate({
    query: pageQuery.extend({
      status: z
        .enum([...MESSAGE_STATUSES, ''])
        .catch('new')
        .default('new'),
    }),
  }),
  async (req, res) => {
    sendSuccess(res, { data: await support.listMessages(req.query) });
  },
);

adminMessagesRouter.get('/:number', byNumber, async (req, res) => {
  sendSuccess(res, { data: await support.getMessage(req.params.number) });
});

adminMessagesRouter.put(
  '/:number/status',
  byNumber,
  validate({ body: z.object({ status: z.enum(MESSAGE_STATUSES, { error: 'INVALID_VALUE' }) }) }),
  async (req, res) => {
    sendSuccess(res, { data: await support.setStatus(req, req.params.number, req.body) });
  },
);
