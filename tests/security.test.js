import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { Customer } from '../src/modules/account/customer.model.js';
import { Category } from '../src/modules/catalog/category.model.js';
import { Product } from '../src/modules/catalog/product.model.js';
import { Order } from '../src/modules/orders/order.model.js';
import { clearOutbox, outbox } from '../src/services/email/index.js';
import { addMember, app, photo, signedIn } from './helpers/admin.js';

/**
 * The common ways a web shop is attacked (OWASP Top 10), tried on the real
 * routes: someone else's data, made-up prices, database operators in the
 * input, extra fields, scripts in names, other websites, no sign-in.
 */
const ACCOUNT = '/api/v1/account';
const ADMIN = '/api/v1/admin';
const SHOP = 'http://localhost:5173';
const shop = () => request.agent(app).set('Origin', SHOP);
const codeOf = (res) => res.body.error?.code;
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
let seq = 0;

const ADDRESS = {
  name: 'Priya Sharma',
  phone: '9876543210',
  pincode: '452001',
  line1: '12, Rose Villa',
  line2: 'MG Road',
  city: 'Indore',
  state: 'Madhya Pradesh',
};
const ITEM = { slug: 'silk-saree', size: 'M', quantity: 1 };

async function shopper(email, name = 'Priya Sharma') {
  const agent = shop();
  const res = await agent
    .post(`${ACCOUNT}/register`)
    .send({ name, email, password: 'mera naya saree' });
  expect(res.status).toBe(201);
  await Customer.updateOne({ email }, { emailVerifiedAt: new Date() });
  const saved = await agent.post(`${ACCOUNT}/addresses`).send(ADDRESS);
  return { agent, addressId: saved.body.data[0].id };
}

const buy = ({ agent, addressId }, body = {}) =>
  agent
    .post(`${ACCOUNT}/orders`)
    .set('Idempotency-Key', `security-test-${Date.now()}-${(seq += 1)}`)
    .send({ items: [ITEM], addressId, paymentMethod: 'cod', expectedTotal: 2049, ...body });

beforeEach(async () => {
  clearOutbox();
  await Category.create({
    _id: 'sarees',
    label: 'Sarees',
    labelKey: 'sarees',
    group: 'Ethnic',
    sizeSet: 'apparel',
    position: 1,
  });
  await Product.create({
    name: 'Silk Saree',
    slug: 'silk-saree',
    category: 'sarees',
    status: 'active',
    images: [photo('s1', 'products')],
    price: 2000,
    mrp: 2000,
    sizes: [{ size: 'M', stock: 5 }],
    colors: ['Red'],
    description: 'A soft silk saree with a zari border for festive days.',
  });
});

describe('someone else’s data', () => {
  it('stays closed to another shopper on every order and address route', async () => {
    const priya = await shopper('priya@mail.test');
    const neha = await shopper('neha@mail.test');
    const placed = await buy(priya);
    expect(placed.status).toBe(201);
    const { number } = placed.body.data;

    const tries = await Promise.all([
      neha.agent.get(`${ACCOUNT}/orders/${number}`),
      neha.agent.post(`${ACCOUNT}/orders/${number}/cancel`).send({ reason: 'other' }),
      neha.agent.post(`${ACCOUNT}/orders/${number}/pay`).send({}),
      neha.agent.put(`${ACCOUNT}/addresses/${priya.addressId}`).send(ADDRESS),
      neha.agent.delete(`${ACCOUNT}/addresses/${priya.addressId}`),
    ]);
    for (const res of tries) expect(res.status).toBe(404);
    expect((await neha.agent.get(`${ACCOUNT}/orders`)).body.data.items).toHaveLength(0);
    // Nor can she have her order sent to Priya's saved address.
    expect((await buy(neha, { addressId: priya.addressId })).status).toBeGreaterThanOrEqual(400);
    expect(await Order.countDocuments()).toBe(1);
    expect((await Order.findOne()).status).toBe('placed');
  });

  it('a shopper’s sign-in opens nothing in the admin', async () => {
    const { agent } = await shopper('priya@mail.test');
    for (const path of ['orders', 'customers', 'settings', 'team', 'products', 'returns']) {
      // From the shop's own pages it is refused before anyone looks at the sign-in.
      expect((await agent.get(`${ADMIN}/${path}`)).status).toBe(403);
      const direct = await agent.get(`${ADMIN}/${path}`).set('Origin', 'http://localhost:5174');
      expect(direct.status).toBe(401);
    }
  });

  it('staff cannot reach what is the owner’s', async () => {
    const staff = await signedIn(await addMember({ role: 'staff', email: 'staff@shop.test' }));
    expect((await staff.get(`${ADMIN}/team`)).status).toBe(403);
    expect((await staff.post(`${ADMIN}/team`).send({})).status).toBe(403);
  });
});

describe('made-up orders', () => {
  it('refuses a made-up total and strange quantities', async () => {
    const priya = await shopper('priya@mail.test');
    expect(codeOf(await buy(priya, { expectedTotal: 1 }))).toBe('PRICE_CHANGED');
    for (const quantity of [0, -1, 1.5, 9999, '1; drop', null]) {
      const res = await buy(priya, { items: [{ ...ITEM, quantity }] });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }
    // A price sent along is ignored: the total is still the shop's.
    const res = await buy(priya, { items: [{ ...ITEM, price: 1 }] });
    expect(res.body.data.totals.total).toBe(2049);
    expect(await Order.countDocuments()).toBe(1);
  });
});

describe('strange input', () => {
  it('takes no database operators where text belongs', async () => {
    await shopper('priya@mail.test');
    const any = { $ne: null };
    const tries = [
      await shop().post(`${ACCOUNT}/login`).send({ email: any, password: any }),
      await shop().post(`${ACCOUNT}/password/reset`).send({ token: any, password: 'new password' }),
      await shop().post(`${ACCOUNT}/email/verify`).send({ token: any }),
      await shop().post('/api/v1/store/orders/track').send({ number: any, phone: any }),
    ];
    for (const res of tries) {
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }
    const search = await request(app).get('/api/v1/store/search?q[$ne]=x&q=(((((a+)%2B)%2B)$');
    expect(search.status).toBeLessThan(500);
  });

  it('ignores fields a shopper may not set', async () => {
    const agent = shop();
    await agent.post(`${ACCOUNT}/register`).send({
      name: 'Sly Person',
      email: 'sly@mail.test',
      password: 'mera naya saree',
      emailVerifiedAt: new Date(),
      role: 'super_admin',
      status: 'blocked',
    });
    await agent.patch(`${ACCOUNT}/me`).send({ name: 'Sly Two', emailVerifiedAt: new Date() });
    const saved = await Customer.findOne({ email: 'sly@mail.test' }).lean();
    expect(saved).toMatchObject({ name: 'Sly Two', status: 'active' });
    expect(saved.emailVerifiedAt).toBeUndefined();
    expect(saved.role).toBeUndefined();
  });

  it('puts no script from a name into an email', async () => {
    await shopper('priya@mail.test', '<img/src=x/onerror=alert(1)>');
    await tick();
    expect(outbox.length).toBeGreaterThan(0);
    for (const mail of outbox) expect(mail.html).not.toContain('<img/src');
  });
});

describe('other websites', () => {
  it('cannot act for a signed-in shopper', async () => {
    const { agent } = await shopper('priya@mail.test');
    const evil = await agent
      .post(`${ACCOUNT}/addresses`)
      .set('Origin', 'https://evil.example')
      .send(ADDRESS);
    expect(evil.status).toBe(403);
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    const none = await agent.post(`${ACCOUNT}/addresses`).unset('Origin').send(ADDRESS);
    expect(none.status).toBe(403);
  });
});
