import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { Customer } from '../src/modules/account/customer.model.js';
import { CustomerSession } from '../src/modules/account/customerSession.model.js';
import { Category } from '../src/modules/catalog/category.model.js';
import { Product } from '../src/modules/catalog/product.model.js';
import { clearOutbox, outbox } from '../src/services/email/index.js';
import { verifyPassword } from '../src/utils/crypto.js';
import { app, browser as adminBrowser, photo, tokenFrom } from './helpers/admin.js';

const URL = '/api/v1/account';
const SHOP_ORIGIN = 'http://localhost:5173';
const PASSWORD = 'mera naya saree';

/** A browser on the shop website: keeps cookies and sends the shop Origin. */
const shop = () => request.agent(app).set('Origin', SHOP_ORIGIN);

const signUp = async (extra = {}) => {
  const agent = shop();
  const res = await agent.post(`${URL}/register`).send({
    name: 'Priya Sharma',
    email: 'priya@mail.test',
    password: PASSWORD,
    ...extra,
  });
  if (res.status !== 201) throw new Error(`sign-up failed: ${JSON.stringify(res.body)}`);
  return { agent, user: res.body.data.user };
};

const codeOf = (res) => res.body.error.code;

describe('shopper sign-up and sign-in', () => {
  it('signs up, sets an httpOnly 30-day cookie for the API, and knows who you are', async () => {
    const agent = shop();
    const res = await agent.post(`${URL}/register`).send({
      name: '  Priya   Sharma ',
      email: 'PRIYA@mail.test ',
      password: PASSWORD,
      phone: '+91 98765 43210',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({
      name: 'Priya Sharma',
      email: 'priya@mail.test',
      phone: '9876543210',
      gender: null,
      birthday: '',
      hasPassword: true,
    });
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toMatch(/^vs_session=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Path=\/api\/v1;/);
    expect(cookie).toMatch(/Expires=/);

    const me = await agent.get(`${URL}/me`);
    expect(me.body.data.user.email).toBe('priya@mail.test');

    const stored = await Customer.findOne().select('+passwordHash').lean();
    expect(stored.passwordHash).not.toContain(PASSWORD);
    expect(await verifyPassword(PASSWORD, stored.passwordHash)).toBe(true);
    // Only a hash of the cookie is stored.
    const token = cookie.split(';')[0].split('=')[1];
    expect((await CustomerSession.findOne().lean()).tokenHash).not.toBe(token);
  });

  it('refuses a taken email, a short password and the email as password', async () => {
    await signUp();
    const taken = await shop()
      .post(`${URL}/register`)
      .send({ name: 'Another', email: 'Priya@mail.test', password: PASSWORD });
    expect(taken.status).toBe(409);
    expect(codeOf(taken)).toBe('EMAIL_TAKEN');
    expect(taken.body.error.field).toBe('email');

    const short = await shop()
      .post(`${URL}/register`)
      .send({ name: 'Short', email: 'short@mail.test', password: 'abc12' });
    expect(short.status).toBe(422);
    expect(short.body.error.details[0]).toMatchObject({
      field: 'password',
      code: 'PASSWORD_TOO_SHORT',
    });

    const same = await shop()
      .post(`${URL}/register`)
      .send({ name: 'Same', email: 'same@mail.test', password: 'Same@mail.test' });
    expect(codeOf(same)).toBe('PASSWORD_IS_EMAIL');
  });

  it('answers "signed out" without an error, and clears a cookie that no longer works', async () => {
    const me = await shop().get(`${URL}/me`);
    expect(me.status).toBe(200);
    expect(me.body.data.user).toBeNull();

    const stale = await shop().get(`${URL}/me`).set('Cookie', 'vs_session=not-a-real-token');
    expect(stale.body.data.user).toBeNull();
    expect(stale.headers['set-cookie'][0]).toMatch(/^vs_session=;/);
  });

  it('moves the 30 days on for a shopper who comes back', async () => {
    const { agent } = await signUp();
    const soon = new Date(Date.now() + 5 * 86_400_000);
    await CustomerSession.updateOne(
      {},
      { lastUsedAt: new Date(Date.now() - 2 * 86_400_000), expiresAt: soon },
    );
    const res = await agent.get(`${URL}/me`);
    expect(res.headers['set-cookie'][0]).toMatch(/^vs_session=[\w-]+;/);
    const session = await CustomerSession.findOne().lean();
    expect(session.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    // Within a day nothing changes.
    expect((await agent.get(`${URL}/me`)).headers['set-cookie']).toBeUndefined();
  });

  it('signs in and out', async () => {
    await signUp();
    const agent = shop();
    const res = await agent
      .post(`${URL}/login`)
      .send({ email: ' PRIYA@mail.test', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe('priya@mail.test');

    const out = await agent.post(`${URL}/logout`);
    expect(out.body.data.signedOut).toBe(true);
    expect((await agent.get(`${URL}/me`)).body.data.user).toBeNull();
    // The sign-up session is still there; only this device signed out.
    expect(await CustomerSession.countDocuments()).toBe(1);
  });

  it('gives one answer for a wrong email or password, then locks after 5 tries', async () => {
    await signUp();
    const wrongEmail = await shop()
      .post(`${URL}/login`)
      .send({ email: 'nobody@mail.test', password: PASSWORD });
    expect(wrongEmail.status).toBe(401);
    expect(codeOf(wrongEmail)).toBe('WRONG_PASSWORD');

    const tries = [];
    for (let i = 0; i < 5; i += 1) {
      tries.push(
        await shop().post(`${URL}/login`).send({ email: 'priya@mail.test', password: 'nope' }),
      );
    }
    expect(tries[0].body.error.params.attemptsLeft).toBe(4);
    expect(tries[4].status).toBe(429);
    expect(codeOf(tries[4])).toBe('TOO_MANY_ATTEMPTS');

    // Locked even with the right password.
    const locked = await shop()
      .post(`${URL}/login`)
      .send({ email: 'priya@mail.test', password: PASSWORD });
    expect(codeOf(locked)).toBe('TOO_MANY_ATTEMPTS');
  });

  it('turns a blocked account away and ends its sessions', async () => {
    const { agent } = await signUp();
    await Customer.updateOne({}, { status: 'blocked' });
    expect((await agent.get(`${URL}/me`)).body.data.user).toBeNull();
    expect(await CustomerSession.countDocuments()).toBe(0);

    const res = await shop()
      .post(`${URL}/login`)
      .send({ email: 'priya@mail.test', password: PASSWORD });
    expect(res.status).toBe(403);
    expect(codeOf(res)).toBe('ACCOUNT_BLOCKED');
  });

  it('accepts requests only from the shop website', async () => {
    const other = await request(app)
      .post(`${URL}/login`)
      .set('Origin', 'http://localhost:5174')
      .send({ email: 'priya@mail.test', password: PASSWORD });
    expect(other.status).toBe(403);
    expect(codeOf(other)).toBe('ORIGIN_NOT_ALLOWED');

    // A change with no Origin at all (not from a browser page) is refused too.
    const none = await request(app)
      .post(`${URL}/login`)
      .send({ email: 'priya@mail.test', password: PASSWORD });
    expect(none.status).toBe(403);
  });

  it('keeps shopper and team cookies apart', async () => {
    const { agent } = await signUp();
    const admin = await agent.get('/api/v1/admin/auth/me').set('Origin', 'http://localhost:5174');
    expect(admin.status).toBe(401);
    // And a team browser is not a shopper.
    const teamMe = await adminBrowser().get(`${URL}/me`);
    expect(teamMe.status).toBe(403);
  });
});

describe('profile and password', () => {
  it('needs a signed-in shopper', async () => {
    const res = await shop().patch(`${URL}/me`).send({ name: 'Someone' });
    expect(res.status).toBe(401);
    expect(codeOf(res)).toBe('SIGN_IN_REQUIRED');
  });

  it('changes and clears profile fields', async () => {
    const { agent } = await signUp({ phone: '9876543210' });
    const res = await agent
      .patch(`${URL}/me`)
      .send({ name: 'Priya S', gender: 'female', birthday: '1995-08-15' });
    expect(res.body.data.user).toMatchObject({
      name: 'Priya S',
      gender: 'female',
      birthday: '1995-08-15',
      phone: '9876543210',
    });

    const cleared = await agent.patch(`${URL}/me`).send({ phone: '', gender: null, birthday: '' });
    expect(cleared.body.data.user).toMatchObject({ phone: '', gender: null, birthday: '' });

    const future = await agent.patch(`${URL}/me`).send({ birthday: '2999-01-01' });
    expect(future.status).toBe(422);
    const impossible = await agent.patch(`${URL}/me`).send({ birthday: '2001-02-30' });
    expect(impossible.status).toBe(422);
    const nothing = await agent.patch(`${URL}/me`).send({});
    expect(nothing.status).toBe(422);
  });

  it('changes the password with the current one and signs out other devices', async () => {
    const { agent } = await signUp();
    const phone = shop();
    await phone.post(`${URL}/login`).send({ email: 'priya@mail.test', password: PASSWORD });

    const wrong = await agent
      .post(`${URL}/me/password`)
      .send({ current: 'not it', password: 'a brand new one' });
    expect(wrong.status).toBe(422);
    expect(codeOf(wrong)).toBe('CURRENT_PASSWORD_WRONG');

    const missing = await agent.post(`${URL}/me/password`).send({ password: 'a brand new one' });
    expect(codeOf(missing)).toBe('CURRENT_PASSWORD_WRONG');

    const ok = await agent
      .post(`${URL}/me/password`)
      .send({ current: PASSWORD, password: 'a brand new one' });
    expect(ok.status).toBe(200);
    expect((await agent.get(`${URL}/me`)).body.data.user).not.toBeNull();
    expect((await phone.get(`${URL}/me`)).body.data.user).toBeNull();

    const login = await shop()
      .post(`${URL}/login`)
      .send({ email: 'priya@mail.test', password: 'a brand new one' });
    expect(login.status).toBe(200);
  });

  it('lets an account without a password set its first one', async () => {
    const { agent } = await signUp();
    await Customer.updateOne({}, { $unset: { passwordHash: 1, passwordSetAt: 1 } });
    expect((await agent.get(`${URL}/me`)).body.data.user.hasPassword).toBe(false);

    const res = await agent.post(`${URL}/me/password`).send({ password: 'first password' });
    expect(res.status).toBe(200);
    expect(res.body.data.user.hasPassword).toBe(true);
  });
});

describe('forgot password', () => {
  it('emails a link (English and Hindi), resets once, signs in and out everywhere', async () => {
    const { agent } = await signUp();
    clearOutbox(); // the "confirm your email" email
    const res = await shop().post(`${URL}/password/forgot`).send({ email: 'PRIYA@mail.test' });
    expect(res.body.data.sent).toBe(true);
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe('priya@mail.test');
    expect(outbox[0].text).toContain('http://localhost:5173/reset-password#');
    expect(outbox[0].text).toContain('नमस्ते Priya');
    expect(outbox[0].html).toContain('you have an account with us');

    // A second request within a minute sends nothing more.
    await shop().post(`${URL}/password/forgot`).send({ email: 'priya@mail.test' });
    expect(outbox).toHaveLength(1);

    const token = tokenFrom(outbox[0]);
    const device = shop();
    const reset = await device
      .post(`${URL}/password/reset`)
      .send({ token, password: 'after the reset' });
    expect(reset.status).toBe(200);
    expect(reset.body.data.user.email).toBe('priya@mail.test');
    expect((await device.get(`${URL}/me`)).body.data.user).not.toBeNull();
    expect((await agent.get(`${URL}/me`)).body.data.user).toBeNull();

    const again = await shop()
      .post(`${URL}/password/reset`)
      .send({ token, password: 'once more please' });
    expect(codeOf(again)).toBe('RESET_LINK_INVALID');
  });

  it('answers the same for an email without an account', async () => {
    const res = await shop().post(`${URL}/password/forgot`).send({ email: 'nobody@mail.test' });
    expect(res.status).toBe(200);
    expect(res.body.data.sent).toBe(true);
    expect(outbox).toHaveLength(0);
  });
});

const address = (extra = {}) => ({
  name: 'Priya Sharma',
  phone: '9876543210',
  email: '',
  pincode: '302001',
  line1: '12, Rose Apartments',
  line2: 'MI Road',
  landmark: '',
  city: 'Jaipur',
  state: 'Rajasthan',
  type: 'home',
  isDefault: false,
  ...extra,
});

describe('addresses', () => {
  let agent;
  beforeEach(async () => {
    ({ agent } = await signUp());
  });

  it('keeps exactly one default, newest first', async () => {
    const first = await agent.post(`${URL}/addresses`).send(address());
    expect(first.status).toBe(201);
    expect(first.body.data).toHaveLength(1);
    expect(first.body.data[0].isDefault).toBe(true); // the only one

    const second = await agent
      .post(`${URL}/addresses`)
      .send(address({ line1: 'Office 4', type: 'work' }));
    expect(second.body.data.map((a) => [a.line1, a.isDefault])).toEqual([
      ['Office 4', false],
      ['12, Rose Apartments', true],
    ]);

    const office = second.body.data[0].id;
    const chosen = await agent.post(`${URL}/addresses/${office}/default`);
    expect(chosen.body.data.map((a) => a.isDefault)).toEqual([true, false]);

    // Removing the default makes the next one the default.
    const removed = await agent.delete(`${URL}/addresses/${office}`);
    expect(removed.body.data).toHaveLength(1);
    expect(removed.body.data[0].isDefault).toBe(true);
  });

  it('edits an address and checks the fields', async () => {
    const [saved] = (await agent.post(`${URL}/addresses`).send(address())).body.data;
    const edited = await agent
      .put(`${URL}/addresses/${saved.id}`)
      .send(address({ city: 'Jodhpur', pincode: '342001' }));
    expect(edited.body.data[0]).toMatchObject({ id: saved.id, city: 'Jodhpur', isDefault: true });

    const bad = await agent
      .post(`${URL}/addresses`)
      .send(address({ phone: '12345', pincode: '000000', state: 'Atlantis' }));
    expect(bad.status).toBe(422);
    expect(bad.body.error.details.map((d) => d.field).sort()).toEqual([
      'phone',
      'pincode',
      'state',
    ]);

    const missing = await agent.delete(`${URL}/addresses/64b000000000000000000000`);
    expect(missing.status).toBe(404);
    expect(codeOf(missing)).toBe('ADDRESS_NOT_FOUND');
  });

  it('stops at 10 addresses', async () => {
    for (let i = 0; i < 10; i += 1) {
      await agent.post(`${URL}/addresses`).send(address({ line1: `House ${i + 1}` }));
    }
    const res = await agent.post(`${URL}/addresses`).send(address());
    expect(res.status).toBe(422);
    expect(codeOf(res)).toBe('ADDRESS_LIMIT');
  });

  it('never shows one shopper another one’s addresses', async () => {
    const [saved] = (await agent.post(`${URL}/addresses`).send(address())).body.data;
    const { agent: other } = await signUp({ email: 'other@mail.test' });
    expect((await other.get(`${URL}/addresses`)).body.data).toEqual([]);
    const res = await other.delete(`${URL}/addresses/${saved.id}`);
    expect(res.status).toBe(404);
  });
});

describe('wishlist', () => {
  let agent;
  beforeEach(async () => {
    await Category.create({
      _id: 'sarees',
      label: 'Sarees',
      labelKey: 'sarees',
      group: 'Ethnic',
      sizeSet: 'apparel',
      position: 1,
    });
    for (const slug of ['red-saree', 'blue-saree', 'green-saree']) {
      await Product.create({
        name: slug.replace('-', ' '),
        slug,
        category: 'sarees',
        status: 'active',
        images: [photo(`${slug}-1`, 'products'), photo(`${slug}-2`, 'products')],
        price: 2000,
        mrp: 2500,
        sizes: [{ size: 'Free Size', stock: 3 }],
        colors: ['Red'],
        description: 'A soft silk saree with a zari border for festive days.',
        specs: [{ label: 'Fabric', value: 'Silk' }],
      });
    }
    ({ agent } = await signUp());
  });

  const listed = async () => (await agent.get(`${URL}/wishlist`)).body.data.map((p) => p.slug);

  it('saves, lists newest first as product cards, and removes', async () => {
    expect((await agent.put(`${URL}/wishlist/red-saree`)).body.data).toEqual({
      slug: 'red-saree',
      saved: true,
    });
    await agent.put(`${URL}/wishlist/blue-saree`);
    await agent.put(`${URL}/wishlist/red-saree`); // already saved: no duplicate
    const cards = (await agent.get(`${URL}/wishlist`)).body.data;
    expect(cards.map((p) => p.slug)).toEqual(['blue-saree', 'red-saree']);
    expect(cards[0]).toMatchObject({ price: 2000, mrp: 2500, categoryLabel: 'Sarees' });

    await agent.delete(`${URL}/wishlist/blue-saree`);
    await agent.delete(`${URL}/wishlist/blue-saree`); // twice is fine
    expect(await listed()).toEqual(['red-saree']);

    const missing = await agent.put(`${URL}/wishlist/no-such-saree`);
    expect(missing.status).toBe(404);
  });

  it('hides a product taken off the shop, and brings it back when it returns', async () => {
    await agent.put(`${URL}/wishlist/red-saree`);
    await Product.updateOne({ slug: 'red-saree' }, { status: 'draft' });
    expect(await listed()).toEqual([]);
    await Product.updateOne({ slug: 'red-saree' }, { status: 'active' });
    expect(await listed()).toEqual(['red-saree']);
  });

  it('merges the phone’s wishlist after sign-in, skipping repeats and unknown products', async () => {
    await agent.put(`${URL}/wishlist/red-saree`);
    const res = await agent
      .post(`${URL}/wishlist/merge`)
      .send({ slugs: ['green-saree', 'red-saree', 'gone-saree', 'blue-saree', 'green-saree'] });
    expect(res.body.data.map((p) => p.slug)).toEqual(['green-saree', 'blue-saree', 'red-saree']);
    expect((await Customer.findOne().lean()).wishlist).toHaveLength(3);
  });

  it('stops at 200 items', async () => {
    const red = await Product.findOne({ slug: 'red-saree' }).lean();
    const fake = Array.from({ length: 200 }, (_, i) => ({
      product: new red._id.constructor(),
      addedAt: new Date(Date.now() - i),
    }));
    await Customer.updateOne({}, { wishlist: fake });
    const res = await agent.put(`${URL}/wishlist/red-saree`);
    expect(res.status).toBe(422);
    expect(codeOf(res)).toBe('WISHLIST_FULL');
  });
});

describe('confirm your email', () => {
  it('emails a link at sign-up that confirms the email, once, on any device', async () => {
    const { agent, user } = await signUp();
    expect(user.emailVerified).toBe(false);
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe('priya@mail.test');
    expect(outbox[0].subject).toContain('confirm your email');
    expect(outbox[0].text).toContain('http://localhost:5173/verify-email#');
    expect(outbox[0].text).toContain('नमस्ते Priya');

    const token = tokenFrom(outbox[0]);
    // Opened on another device, signed out: confirmed, but no account details shared.
    const res = await shop().post(`${URL}/email/verify`).send({ token });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ verified: true, user: null });
    expect((await agent.get(`${URL}/me`)).body.data.user.emailVerified).toBe(true);

    const again = await agent.post(`${URL}/email/verify`).send({ token });
    expect(codeOf(again)).toBe('VERIFY_LINK_INVALID');
  });

  it('answers with the shopper when opened where they are signed in', async () => {
    const { agent } = await signUp();
    const res = await agent.post(`${URL}/email/verify`).send({ token: tokenFrom(outbox[0]) });
    expect(res.body.data.user).toMatchObject({ email: 'priya@mail.test', emailVerified: true });
  });

  it('sends again when asked, at most once a minute, and not once confirmed', async () => {
    const { agent } = await signUp();
    const soon = await agent.post(`${URL}/me/email/verify`);
    expect(soon.status).toBe(429);
    expect(codeOf(soon)).toBe('VERIFY_EMAIL_TOO_SOON');

    await Customer.updateOne({}, { 'emailVerify.sentAt': new Date(Date.now() - 61_000) });
    const resent = await agent.post(`${URL}/me/email/verify`);
    expect(resent.body.data).toEqual({ sent: true });
    expect(outbox).toHaveLength(2);
    // Only the newest link works.
    expect(
      codeOf(
        await shop()
          .post(`${URL}/email/verify`)
          .send({ token: tokenFrom(outbox[0]) }),
      ),
    ).toBe('VERIFY_LINK_INVALID');
    await shop()
      .post(`${URL}/email/verify`)
      .send({ token: tokenFrom(outbox[1]) });

    const done = await agent.post(`${URL}/me/email/verify`);
    expect(done.body.data).toEqual({ sent: false, verified: true });
    expect(outbox).toHaveLength(2);
  });

  const codeFrom = (mail) => mail.text.match(/code on our website: (\d{6})/)[1];
  const typeCode = (agent, code) => agent.post(`${URL}/me/email/verify/code`).send({ code });
  const otherCode = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

  it('confirms with the 6-digit code from the email, and stores no plain code', async () => {
    const { agent } = await signUp();
    const code = codeFrom(outbox[0]);
    expect(outbox[0].html).toContain(code);
    const stored = await Customer.findOne().select('+emailVerify.codeHash').lean();
    expect(JSON.stringify(stored)).not.toContain(`"${code}"`);

    const wrong = await typeCode(agent, otherCode(code));
    expect(wrong.status).toBe(400);
    expect(codeOf(wrong)).toBe('VERIFY_CODE_WRONG');

    const right = await typeCode(agent, code);
    expect(right.status).toBe(200);
    expect(right.body.data.user.emailVerified).toBe(true);
    expect((await agent.get(`${URL}/me`)).body.data.user.emailVerified).toBe(true);
    // The link of the same email is finished too.
    const link = await shop()
      .post(`${URL}/email/verify`)
      .send({ token: tokenFrom(outbox[0]) });
    expect(codeOf(link)).toBe('VERIFY_LINK_INVALID');
  });

  it('stops a code after 5 wrong tries, even sent at once; a new email works', async () => {
    const { agent } = await signUp();
    const code = codeFrom(outbox[0]);
    const tries = await Promise.all(
      Array.from({ length: 8 }, () => typeCode(agent, otherCode(code))),
    );
    expect(tries.filter((r) => codeOf(r) === 'VERIFY_CODE_WRONG')).toHaveLength(5);
    expect(codeOf(await typeCode(agent, code))).toBe('VERIFY_CODE_EXPIRED');

    await Customer.updateOne({}, { 'emailVerify.sentAt': new Date(Date.now() - 61_000) });
    await agent.post(`${URL}/me/email/verify`);
    expect((await typeCode(agent, codeFrom(outbox[1]))).status).toBe(200);
  });

  it('refuses an old code, a code of another shopper, and a signed-out try', async () => {
    const { agent } = await signUp();
    const code = codeFrom(outbox[0]);
    const other = await signUp({ email: 'neha@mail.test' });
    if (codeFrom(outbox[1]) !== code) {
      expect(codeOf(await typeCode(other.agent, code))).toBe('VERIFY_CODE_WRONG');
    }
    expect((await typeCode(shop(), code)).status).toBe(401);
    await Customer.updateOne(
      { email: 'priya@mail.test' },
      { 'emailVerify.codeExpiresAt': new Date(Date.now() - 1000) },
    );
    expect(codeOf(await typeCode(agent, code))).toBe('VERIFY_CODE_EXPIRED');
  });

  it('refuses an expired link', async () => {
    await signUp();
    await Customer.updateOne({}, { 'emailVerify.expiresAt': new Date(Date.now() - 1000) });
    const res = await shop()
      .post(`${URL}/email/verify`)
      .send({ token: tokenFrom(outbox[0]) });
    expect(codeOf(res)).toBe('VERIFY_LINK_INVALID');
  });

  it('a password reset also confirms the email (the link reached the inbox)', async () => {
    await signUp();
    clearOutbox();
    await shop().post(`${URL}/password/forgot`).send({ email: 'priya@mail.test' });
    const res = await shop()
      .post(`${URL}/password/reset`)
      .send({ token: tokenFrom(outbox[0]), password: 'after the reset' });
    expect(res.body.data.user.emailVerified).toBe(true);
  });
});
