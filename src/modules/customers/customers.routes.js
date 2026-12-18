import { Router } from 'express';
import { z } from 'zod';
import { COD_OFF_REASONS, CUSTOMER_NOTE_MAX } from '../../config/customers.js';
import { PERMISSIONS } from '../../config/permissions.js';
import { requirePermission } from '../../middlewares/requirePermission.js';
import { validate } from '../../middlewares/validate.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import { objectId, text } from '../../utils/schemas.js';
import * as customers from './customers.service.js';

/**
 * /admin/customers, for people who handle customers:
 *   GET  /                  ?tab=&q=&sort=&page=
 *   GET  /export            the same list as CSV rows (owner only)
 *   GET  /:id               profile
 *   POST /:id/notes         { text }
 *   PUT  /:id/cod           { allowed, reason }
 */
export const adminCustomersRouter = Router();
adminCustomersRouter.use(requirePermission(PERMISSIONS.CUSTOMERS));

const listQuery = z.object({
  tab: z.string().max(20).optional().catch(undefined),
  q: z.string().trim().max(80).optional().catch(undefined),
  sort: z.string().max(20).optional().catch(undefined),
  page: z.coerce.number().int().min(1).catch(1).default(1),
});
const byId = validate({ params: z.object({ id: objectId }) });

adminCustomersRouter.get('/', validate({ query: listQuery }), async (req, res) => {
  sendSuccess(res, { data: await customers.listCustomers(req, req.query) });
});

adminCustomersRouter.get(
  '/export',
  requirePermission(PERMISSIONS.CUSTOMERS_EXPORT, 'CUSTOMERS_EXPORT_OWNER_ONLY'),
  validate({ query: listQuery }),
  async (req, res) => {
    sendSuccess(res, { data: { rows: await customers.exportCustomers(req, req.query) } });
  },
);

adminCustomersRouter.get('/:id', byId, async (req, res) => {
  sendSuccess(res, { data: await customers.getCustomer(req, req.params.id) });
});

adminCustomersRouter.post(
  '/:id/notes',
  byId,
  validate({ body: z.object({ text: text(CUSTOMER_NOTE_MAX, { required: 'NOTE_EMPTY' }) }) }),
  async (req, res) => {
    sendCreated(res, await customers.addNote(req, req.params.id, req.body));
  },
);

const codBody = z
  .object({
    allowed: z.boolean({ error: 'INVALID_VALUE' }),
    reason: z.enum(COD_OFF_REASONS).optional(),
  })
  .refine((b) => b.allowed || b.reason, { message: 'REASON_REQUIRED', path: ['reason'] });

adminCustomersRouter.put('/:id/cod', byId, validate({ body: codBody }), async (req, res) => {
  sendSuccess(res, { data: await customers.setCod(req, req.params.id, req.body) });
});
