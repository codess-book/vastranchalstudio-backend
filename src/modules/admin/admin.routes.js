import { Router } from 'express';
import { PERMISSIONS } from '../../config/permissions.js';
import { adminOrigin } from '../../middlewares/adminOrigin.js';
import { adminLimiter, authLimiter, loginLimiter } from '../../middlewares/rateLimiter.js';
import { requireAdmin } from '../../middlewares/requireAdmin.js';
import { requirePermission } from '../../middlewares/requirePermission.js';
import { validate } from '../../middlewares/validate.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import { recordActivity } from '../activity/activity.service.js';
import { categoryRouter } from '../catalog/category.routes.js';
import { mediaRouter } from '../catalog/media.routes.js';
import { productRouter, stockRouter } from '../catalog/product.routes.js';
import { contentRouter } from '../content/content.routes.js';
import { couponRouter } from '../coupons/coupon.routes.js';
import { notificationRouter } from '../notifications/notification.routes.js';
import { adminOrdersRouter, dashboardRouter } from '../orders/adminOrders.routes.js';
import { adminReturnsRouter } from '../returns/returns.routes.js';
import { adminCustomersRouter } from '../customers/customers.routes.js';
import { adminMessagesRouter } from '../support/support.routes.js';
import { adminReviewsRouter } from '../catalog/reviews.routes.js';
import { settingsRouter } from '../settings/settings.routes.js';
import * as schemas from './admin.schemas.js';
import * as auth from './adminAuth.service.js';
import { clearSessionCookie, createSession, findSession } from './adminSession.js';
import * as team from './team.service.js';

/**
 * Everything under /api/v1/admin. Only the admin website may call it
 * (adminOrigin); every route after the sign-in ones needs a signed-in team
 * member (requireAdmin), and each section checks its own permission.
 */
export const adminRouter = Router();

adminRouter.use(adminLimiter);
adminRouter.use(adminOrigin);

// ── Signing in (no session needed) ──────────────────────────────────────────

const sessionBody = (admin, session) => ({
  user: auth.publicUser(admin),
  expiresAt: session.expiresAt,
});

adminRouter.post(
  '/auth/login',
  loginLimiter,
  validate({ body: schemas.loginBody }),
  async (req, res) => {
    const admin = await auth.checkPassword(req.body);
    const session = await createSession(res, req, admin._id, { remember: req.body.remember });
    req.admin = { id: String(admin._id) };
    await recordActivity(req, {
      action: 'admin.signed_in',
      target: { kind: 'admin', id: admin._id },
    });
    sendSuccess(res, { data: sessionBody(admin, session) });
  },
);

adminRouter.post('/auth/logout', async (req, res) => {
  const session = await findSession(req);
  if (session) await session.deleteOne();
  clearSessionCookie(res);
  sendSuccess(res, { data: { signedOut: true } });
});

adminRouter.post(
  '/auth/forgot-password',
  authLimiter,
  validate({ body: schemas.forgotPasswordBody }),
  async (req, res) => {
    await auth.requestPasswordReset(req.body);
    sendSuccess(res, { data: { sent: true } });
  },
);

adminRouter.post(
  '/auth/reset-password',
  authLimiter,
  validate({ body: schemas.resetPasswordBody }),
  async (req, res) => {
    sendSuccess(res, { data: await auth.resetPassword(req, req.body) });
  },
);

// The token travels in the body, never the URL, so it stays out of logs.
adminRouter.post(
  '/auth/invite',
  authLimiter,
  validate({ body: schemas.inviteTokenBody }),
  async (req, res) => {
    sendSuccess(res, { data: await auth.getInvite(req.body) });
  },
);

adminRouter.post(
  '/auth/accept-invite',
  authLimiter,
  validate({ body: schemas.acceptInviteBody }),
  async (req, res) => {
    sendSuccess(res, { data: await auth.acceptInvite(req, req.body) });
  },
);

// ── Signed in ───────────────────────────────────────────────────────────────

adminRouter.use(requireAdmin);

adminRouter.get('/auth/me', (req, res) => {
  sendSuccess(res, {
    data: { user: req.admin, expiresAt: req.adminSession.expiresAt },
  });
});

// ── Team (owners only) ──────────────────────────────────────────────────────

const teamRouter = Router();
teamRouter.use(requirePermission(PERMISSIONS.TEAM, 'TEAM_OWNER_ONLY'));

teamRouter.get('/', async (req, res) => {
  sendSuccess(res, { data: await team.listTeam(req) });
});

teamRouter.post('/', validate({ body: schemas.inviteBody }), async (req, res) => {
  sendCreated(res, await team.inviteMember(req, req.body));
});

teamRouter.patch(
  '/:id',
  validate({ params: schemas.memberParams, body: schemas.updateMemberBody }),
  async (req, res) => {
    const { role, status } = req.body;
    const member = role
      ? await team.changeRole(req, req.params.id, role)
      : await team.setStatus(req, req.params.id, status);
    sendSuccess(res, { data: member });
  },
);

teamRouter.post('/:id/resend', validate({ params: schemas.memberParams }), async (req, res) => {
  sendSuccess(res, { data: await team.resendInvite(req, req.params.id) });
});

teamRouter.post('/:id/link', validate({ params: schemas.memberParams }), async (req, res) => {
  sendSuccess(res, { data: await team.createInviteLink(req, req.params.id) });
});

teamRouter.delete('/:id', validate({ params: schemas.memberParams }), async (req, res) => {
  sendSuccess(res, { data: await team.cancelInvite(req, req.params.id) });
});

adminRouter.use('/team', teamRouter);

// ── Catalog ─────────────────────────────────────────────────────────────────

adminRouter.use('/categories', categoryRouter);
adminRouter.use('/media', mediaRouter);
adminRouter.use('/products', productRouter);
adminRouter.use('/reviews', adminReviewsRouter);
adminRouter.use(stockRouter);

// ── Website content ─────────────────────────────────────────────────────────

adminRouter.use(contentRouter);

// ── Store settings and coupons ──────────────────────────────────────────────

adminRouter.use('/settings', settingsRouter);
adminRouter.use('/coupons', couponRouter);

// ── Orders and the dashboard ────────────────────────────────────────────────

adminRouter.use('/orders', adminOrdersRouter);
adminRouter.use('/returns', adminReturnsRouter);
adminRouter.use('/customers', adminCustomersRouter);
adminRouter.use('/messages', adminMessagesRouter);
adminRouter.use('/dashboard', dashboardRouter);
adminRouter.use('/notifications', notificationRouter);
