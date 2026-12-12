import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { can, PERMISSIONS as P, permissionsFor } from '../src/config/permissions.js';
import { requirePermission } from '../src/middlewares/requirePermission.js';
import { errorApp } from './helpers/errorApp.js';

describe('role permissions', () => {
  it('gives the owner everything', () => {
    for (const permission of Object.values(P)) {
      expect(can({ role: 'super_admin' }, permission)).toBe(true);
    }
  });

  it('keeps team and settings for the owner only', () => {
    for (const role of ['manager', 'staff']) {
      expect(can({ role }, P.TEAM)).toBe(false);
      expect(can({ role }, P.SETTINGS)).toBe(false);
      expect(can({ role }, P.CUSTOMERS_EXPORT)).toBe(false);
    }
  });

  it('keeps sales figures and the catalog away from staff', () => {
    expect(can({ role: 'staff' }, P.REPORTS)).toBe(false);
    expect(can({ role: 'staff' }, P.PRODUCTS)).toBe(false);
    expect(can({ role: 'staff' }, P.ORDERS)).toBe(true);
  });

  it('refuses people without a known role', () => {
    expect(can(null, P.ORDERS)).toBe(false);
    expect(can({ role: 'customer' })).toBe(false);
    expect(permissionsFor('nobody')).toEqual([]);
  });
});

describe('requirePermission', () => {
  const app = (admin) =>
    errorApp((a) => {
      a.use((req, _res, next) => {
        req.admin = admin;
        next();
      });
      a.get('/settings', requirePermission(P.SETTINGS, 'SETTINGS_OWNER_ONLY'), (_req, res) =>
        res.json({ ok: true }),
      );
    });

  it('asks for sign-in when nobody is signed in', async () => {
    const res = await request(app(undefined)).get('/settings');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('refuses with the route’s own code', async () => {
    const res = await request(app({ id: '1', role: 'manager' })).get('/settings');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('SETTINGS_OWNER_ONLY');
  });

  it('lets the right role through', async () => {
    const res = await request(app({ id: '1', role: 'super_admin' })).get('/settings');
    expect(res.status).toBe(200);
  });
});
