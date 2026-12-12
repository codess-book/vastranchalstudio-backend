import { AdminUser } from '../modules/admin/adminUser.model.js';
import { ADMIN_COOKIE, clearSessionCookie, findSession } from '../modules/admin/adminSession.js';
import { AppError } from '../utils/AppError.js';

const TOUCH_EVERY_MS = 5 * 60_000;

/**
 * Admin routes: the request must carry a live session of an active team
 * member. The person and their role are read from the database on every
 * request, so a role change or turned-off sign-in applies from the next click.
 * Sets req.admin = { id, name, email, role } and req.adminSession.
 */
export async function requireAdmin(req, res, next) {
  const session = await findSession(req);
  if (!session) {
    if (req.cookies?.[ADMIN_COOKIE]) clearSessionCookie(res);
    throw AppError.unauthorized('SESSION_EXPIRED', 'Please sign in');
  }

  const admin = await AdminUser.findById(session.admin).lean();
  if (!admin || admin.status !== 'active') {
    await session.deleteOne();
    clearSessionCookie(res);
    throw AppError.unauthorized('SESSION_EXPIRED', 'Please sign in');
  }

  req.admin = { id: String(admin._id), name: admin.name, email: admin.email, role: admin.role };
  req.adminSession = session;

  if (Date.now() - session.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
    await session.updateOne({ lastUsedAt: new Date() });
  }
  next();
}
