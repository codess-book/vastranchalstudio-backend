import { Router } from 'express';
import { z } from 'zod';
import { can, PERMISSIONS } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { MEDIA_PURPOSES, signUpload } from '../../services/media/index.js';
import { AppError } from '../../utils/AppError.js';
import { sendSuccess } from '../../utils/response.js';

/** Who may upload for what: the same permission as editing that thing. */
const PERMISSION_FOR = {
  products: PERMISSIONS.PRODUCTS,
  categories: PERMISSIONS.CATEGORIES,
  banners: PERMISSIONS.CONTENT,
  reels: PERMISSIONS.CONTENT,
  lookbook: PERMISSIONS.CONTENT,
  pages: PERMISSIONS.CONTENT,
};

const signBody = z.object({
  kind: z.enum(['image', 'video'], { error: 'INVALID_VALUE' }),
  purpose: z.enum(MEDIA_PURPOSES, { error: 'INVALID_VALUE' }),
});

/** POST /admin/media/sign: permission for the browser to upload one file to Cloudinary. */
export const mediaRouter = Router();

mediaRouter.post('/sign', validate({ body: signBody }), (req, res) => {
  if (!can(req.admin, PERMISSION_FOR[req.body.purpose])) throw AppError.forbidden();
  sendSuccess(res, { data: signUpload(req.body) });
});
