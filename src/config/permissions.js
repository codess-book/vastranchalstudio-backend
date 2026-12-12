/**
 * Team roles and what each may do. Mirrors the admin's
 * src/config/permissions.js, which only hides what a person can't use:
 * this copy is the one that is enforced, on every request.
 *
 *  - super_admin: the owner. Everything, including team and store settings.
 *  - manager:     runs the store day to day: catalog, orders, content.
 *  - staff:       packing and customer support: orders, returns, customers.
 */
export const ROLES = Object.freeze(['super_admin', 'manager', 'staff']);

export const PERMISSIONS = Object.freeze({
  DASHBOARD: 'dashboard.view',
  /** Sales totals and reports. Staff see orders to handle, not revenue. */
  REPORTS: 'reports.view',
  ORDERS: 'orders.manage',
  RETURNS: 'returns.manage',
  CUSTOMERS: 'customers.view',
  /** Download the customer list (phone numbers, emails). Owner only. */
  CUSTOMERS_EXPORT: 'customers.export',
  PRODUCTS: 'products.manage',
  CATEGORIES: 'categories.manage',
  CONTENT: 'content.manage',
  COUPONS: 'coupons.manage',
  TEAM: 'team.manage',
  SETTINGS: 'settings.manage',
});

const P = PERMISSIONS;

const ROLE_PERMISSIONS = Object.freeze({
  super_admin: Object.freeze(Object.values(P)),
  manager: Object.freeze([
    P.DASHBOARD,
    P.REPORTS,
    P.ORDERS,
    P.RETURNS,
    P.CUSTOMERS,
    P.PRODUCTS,
    P.CATEGORIES,
    P.CONTENT,
    P.COUPONS,
  ]),
  staff: Object.freeze([P.DASHBOARD, P.ORDERS, P.RETURNS, P.CUSTOMERS]),
});

/** can(admin, PERMISSIONS.ORDERS). No permission given means "any active team member". */
export function can(admin, permission) {
  if (!admin || !ROLE_PERMISSIONS[admin.role]) return false;
  if (!permission) return true;
  return ROLE_PERMISSIONS[admin.role].includes(permission);
}

export const permissionsFor = (role) => ROLE_PERMISSIONS[role] ?? [];
