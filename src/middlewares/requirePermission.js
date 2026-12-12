import { can } from '../config/permissions.js';
import { AppError } from '../utils/AppError.js';

/**
 * Lets the request through only if the signed-in team member (req.admin,
 * set by the admin auth middleware) has the permission.
 *
 *   router.get('/', requirePermission(PERMISSIONS.ORDERS), controller.list)
 *
 * 401 when nobody is signed in, 403 when their role doesn't allow it. `code`
 * lets a route explain itself, e.g. 'SETTINGS_OWNER_ONLY'.
 */
export function requirePermission(permission, code = 'FORBIDDEN') {
  return (req, _res, next) => {
    if (!req.admin) return next(AppError.unauthorized());
    if (!can(req.admin, permission)) {
      return next(AppError.forbidden(code, `Missing permission: ${permission ?? 'admin'}`));
    }
    return next();
  };
}
