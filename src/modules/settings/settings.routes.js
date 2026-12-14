import { Router } from 'express';
import { PERMISSIONS } from '../../config/permissions.js';
import { requirePermission } from '../../middlewares/requirePermission.js';
import { validate } from '../../middlewares/validate.js';
import { sendSuccess } from '../../utils/response.js';
import { sectionParams } from './settings.schemas.js';
import * as settings from './settings.service.js';

/**
 * /admin/settings. Every team member may read them (packing slips, page
 * previews and customer tags use them); only the owner may change them.
 */
export const settingsRouter = Router();

settingsRouter.get('/', async (_req, res) => {
  sendSuccess(res, { data: await settings.getSettings() });
});

settingsRouter.put(
  '/:section',
  requirePermission(PERMISSIONS.SETTINGS, 'SETTINGS_OWNER_ONLY'),
  validate({ params: sectionParams }),
  async (req, res) => {
    sendSuccess(res, {
      data: await settings.saveSection(req, req.params.section, req.body),
    });
  },
);
