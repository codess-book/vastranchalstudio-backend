import { beforeEach, describe, expect, it } from 'vitest';
import { Activity } from '../src/modules/activity/activity.model.js';
import { AdminSession } from '../src/modules/admin/adminSession.model.js';
import { AdminUser } from '../src/modules/admin/adminUser.model.js';
import { outbox } from '../src/services/email/index.js';
import { verifyPassword } from '../src/utils/crypto.js';
import {
  addMember,
  ADMIN_ORIGIN,
  app,
  browser,
  PASSWORD,
  signedIn,
  tokenFrom,
} from './helpers/admin.js';
import request from 'supertest';

const URL = '/api/v1/admin/auth';

describe('admin sign-in', () => {
  let owner;
  beforeEach(async () => {
    owner = await addMember();
  });

  it('signs in, sets an httpOnly cookie for admin routes only, and knows who you are', async () => {
    const agent = browser();
    const res = await agent
      .post(`${URL}/login`)
      .send({ email: 'OWNER@shop.test ', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data.user).toEqual({
      id: owner.id,
      name: 'Neha Kapoor',
      email: 'owner@shop.test',
      role: 'super_admin',
    });
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toMatch(/^vs_admin=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Path=\/api\/v1\/admin/);
    expect(cookie).not.toMatch(/Max-Age/); // browser-session cookie without "remember me"

    const me = await agent.get(`${URL}/me`);
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe('owner@shop.test');

    // Only a hash of the cookie is stored.
    const token = cookie.split(';')[0].split('=')[1];
    const stored = await AdminSession.findOne().lean();
    expect(stored.tokenHash).not.toBe(token);
    expect((await AdminUser.findById(owner.id)).lastSignInAt).toBeInstanceOf(Date);
    expect(await Activity.countDocuments({ action: 'admin.signed_in' })).toBe(1);
  });

  it('"remember me" keeps the session for 7 days, otherwise 8 hours', async () => {
    const remember = await browser()
      .post(`${URL}/login`)
      .send({ email: owner.email, password: PASSWORD, remember: true });
    expect(remember.headers['set-cookie'][0]).toMatch(/Max-Age=604800/);
    const days = (new Date(remember.body.data.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);

    const normal = await browser()
      .post(`${URL}/login`)
      .send({ email: owner.email, password: PASSWORD });
    const hours = (new Date(normal.body.data.expiresAt) - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(7.9);
    expect(hours).toBeLessThanOrEqual(8);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const wrong = await browser()
      .post(`${URL}/login`)
      .send({ email: owner.email, password: 'nope' });
    const unknown = await browser()
      .post(`${URL}/login`)
      .send({ email: 'nobody@shop.test', password: 'nope' });
    for (const res of [wrong, unknown]) {
      expect(res.status).toBe(401);
      expect(res.body.error).toMatchObject({ code: 'WRONG_PASSWORD', params: { attemptsLeft: 4 } });
    }
  });

  it('locks the email for 15 minutes after 5 wrong passwords, even the right one', async () => {
    const tryWith = (password) =>
      browser().post(`${URL}/login`).send({ email: owner.email, password });
    for (let left = 4; left >= 1; left -= 1) {
      expect((await tryWith('nope')).body.error.params.attemptsLeft).toBe(left);
    }
    const fifth = await tryWith('nope');
    expect(fifth.status).toBe(429);
    expect(fifth.body.error).toMatchObject({ code: 'TOO_MANY_ATTEMPTS', params: { count: 15 } });

    const right = await tryWith(PASSWORD);
    expect(right.status).toBe(429);
    expect(right.body.error.code).toBe('TOO_MANY_ATTEMPTS');
  });

  it('starts counting again after a successful sign-in', async () => {
    const tryWith = (password) =>
      browser().post(`${URL}/login`).send({ email: owner.email, password });
    await tryWith('nope');
    await tryWith('nope');
    expect((await tryWith(PASSWORD)).status).toBe(200);
    expect((await tryWith('nope')).body.error.params.attemptsLeft).toBe(4);
  });

  it('refuses turned-off and invited people', async () => {
    await addMember({ email: 'off@shop.test', status: 'deactivated', role: 'staff' });
    const off = await browser()
      .post(`${URL}/login`)
      .send({ email: 'off@shop.test', password: PASSWORD });
    expect(off.status).toBe(403);
    expect(off.body.error.code).toBe('ACCOUNT_DEACTIVATED');

    await addMember({ email: 'new@shop.test', status: 'invited', password: null });
    const invited = await browser()
      .post(`${URL}/login`)
      .send({ email: 'new@shop.test', password: PASSWORD });
    expect(invited.body.error.code).toBe('WRONG_PASSWORD');
  });

  it('checks the input', async () => {
    const res = await browser().post(`${URL}/login`).send({ email: 'not-an-email', password: '' });
    expect(res.status).toBe(422);
    expect(res.body.error.details.map((d) => d.code)).toEqual([
      'EMAIL_FORMAT',
      'PASSWORD_REQUIRED',
    ]);
  });

  it('signs out: the cookie stops working', async () => {
    const agent = await signedIn(owner);
    const out = await agent.post(`${URL}/logout`);
    expect(out.status).toBe(200);
    expect(await AdminSession.countDocuments()).toBe(0);
    const me = await agent.get(`${URL}/me`);
    expect(me.status).toBe(401);
    expect(me.body.error.code).toBe('SESSION_EXPIRED');
  });

  it('needs a session for admin routes', async () => {
    const res = await browser().get(`${URL}/me`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_EXPIRED');
  });

  it('ends a session past its time', async () => {
    const agent = await signedIn(owner);
    await AdminSession.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });
    expect((await agent.get(`${URL}/me`)).status).toBe(401);
  });

  it('only the admin website may use admin routes', async () => {
    const fromStore = await request(app)
      .post(`${URL}/login`)
      .set('Origin', 'http://localhost:5173')
      .send({ email: owner.email, password: PASSWORD });
    expect(fromStore.status).toBe(403);
    expect(fromStore.body.error.code).toBe('ORIGIN_NOT_ALLOWED');

    // A change with no Origin at all (a forged form post, a script) is refused too.
    const noOrigin = await request(app)
      .post(`${URL}/login`)
      .send({ email: owner.email, password: PASSWORD });
    expect(noOrigin.status).toBe(403);

    const ok = await request(app)
      .post(`${URL}/login`)
      .set('Origin', ADMIN_ORIGIN)
      .send({ email: owner.email, password: PASSWORD });
    expect(ok.status).toBe(200);
  });
});

describe('forgot and reset password', () => {
  let owner;
  beforeEach(async () => {
    owner = await addMember();
  });

  it('answers the same whether or not the email is on the team', async () => {
    const known = await browser().post(`${URL}/forgot-password`).send({ email: owner.email });
    const unknown = await browser().post(`${URL}/forgot-password`).send({ email: 'x@shop.test' });
    expect(known.body).toEqual(unknown.body);
    expect(known.body.data).toEqual({ sent: true });
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe(owner.email);
    expect(outbox[0].text).toContain('http://localhost:5174/reset-password#');
  });

  it('sends at most one email a minute', async () => {
    await browser().post(`${URL}/forgot-password`).send({ email: owner.email });
    await browser().post(`${URL}/forgot-password`).send({ email: owner.email });
    expect(outbox).toHaveLength(1);
  });

  it('sends nothing to turned-off people', async () => {
    await addMember({ email: 'off@shop.test', status: 'deactivated' });
    await browser().post(`${URL}/forgot-password`).send({ email: 'off@shop.test' });
    expect(outbox).toHaveLength(0);
  });

  it('sets the new password once, signs out everywhere and clears the lockout', async () => {
    const other = await signedIn(owner);
    await browser().post(`${URL}/login`).send({ email: owner.email, password: 'nope' });
    await browser().post(`${URL}/forgot-password`).send({ email: owner.email });
    const token = tokenFrom(outbox[0]);

    const reset = await browser()
      .post(`${URL}/reset-password`)
      .send({ token, password: 'a brand new password' });
    expect(reset.status).toBe(200);
    expect((await other.get(`${URL}/me`)).status).toBe(401);

    const login = await browser()
      .post(`${URL}/login`)
      .send({ email: owner.email, password: 'a brand new password' });
    expect(login.status).toBe(200);

    const again = await browser()
      .post(`${URL}/reset-password`)
      .send({ token, password: 'another one here' });
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('RESET_LINK_INVALID');
  });

  it('refuses an expired link, a short password and the email as password', async () => {
    await browser().post(`${URL}/forgot-password`).send({ email: owner.email });
    const token = tokenFrom(outbox[0]);

    const short = await browser().post(`${URL}/reset-password`).send({ token, password: 'short' });
    expect(short.status).toBe(422);
    expect(short.body.error).toMatchObject({
      code: 'PASSWORD_TOO_SHORT',
      field: 'password',
      params: { min: 10 },
    });

    const email = await browser()
      .post(`${URL}/reset-password`)
      .send({ token, password: 'Owner@shop.test' });
    expect(email.body.error).toMatchObject({ code: 'PASSWORD_IS_EMAIL', field: 'password' });

    await AdminUser.updateOne({}, { 'passwordReset.expiresAt': new Date(Date.now() - 1000) });
    const expired = await browser()
      .post(`${URL}/reset-password`)
      .send({ token, password: 'a brand new password' });
    expect(expired.body.error.code).toBe('RESET_LINK_INVALID');
  });
});

describe('accepting an invite', () => {
  it('shows who it is for, sets the password once, then they can sign in', async () => {
    const owner = await addMember();
    const agent = await signedIn(owner);
    await agent
      .post('/api/v1/admin/team')
      .send({ name: 'Aman Verma', email: 'aman@shop.test', role: 'staff' });
    const token = tokenFrom(outbox[0]);
    expect(outbox[0].text).toContain('http://localhost:5174/invite#');
    expect(outbox[0].text).toContain(
      'Neha (Owner) has added you to the Vastranchal Studio team as Staff',
    );
    expect(outbox[0].subject).toBe('Neha added you to the Vastranchal Studio team');
    expect(outbox[0].html).toContain('Choose your password');

    const check = await browser().post(`${URL}/invite`).send({ token });
    expect(check.body.data).toEqual({ name: 'Aman Verma', email: 'aman@shop.test', role: 'staff' });

    const accept = await browser()
      .post(`${URL}/accept-invite`)
      .send({ token, password: 'my packing password' });
    expect(accept.status).toBe(200);
    const aman = await AdminUser.findOne({ email: 'aman@shop.test' }).select('+passwordHash');
    expect(aman.status).toBe('active');
    expect(aman.joinedAt).toBeInstanceOf(Date);
    expect(aman.passwordHash).toMatch(/^scrypt\$/);
    expect(await verifyPassword('my packing password', aman.passwordHash)).toBe(true);

    const login = await browser()
      .post(`${URL}/login`)
      .send({ email: 'aman@shop.test', password: 'my packing password' });
    expect(login.body.data.user.role).toBe('staff');

    const reuse = await browser()
      .post(`${URL}/accept-invite`)
      .send({ token, password: 'my packing password' });
    expect(reuse.status).toBe(400);
    expect(reuse.body.error.code).toBe('INVITE_LINK_INVALID');
  });

  it('refuses a made-up or expired link', async () => {
    const bad = await browser()
      .post(`${URL}/invite`)
      .send({ token: 'x'.repeat(43) });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVITE_LINK_INVALID');
  });
});
