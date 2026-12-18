import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Customer } from '../src/modules/account/customer.model.js';
import { Category } from '../src/modules/catalog/category.model.js';
import { Product } from '../src/modules/catalog/product.model.js';
import { Notification } from '../src/modules/notifications/notification.model.js';
import { addMember, ADMIN_ORIGIN, app, photo, signedIn } from './helpers/admin.js';
import { fakeRazorpay } from './helpers/razorpay.js';

const URL = '/api/v1/account';
const BELL = '/api/v1/admin/notifications';
let keySeq = 0;
const newKey = () => `test-bell-key-${Date.now()}-${(keySeq += 1)}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check, ms = 2000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out waiting');
    await sleep(20);
  }
}

async function shopper(email = 'priya@mail.test') {
  const agent = request.agent(app).set('Origin', 'http://localhost:5173');
  await agent
    .post(`${URL}/register`)
    .send({ name: 'Priya Sharma', email, password: 'mera naya saree' });
  await Customer.updateOne({ email }, { emailVerifiedAt: new Date() });
  const saved = await agent.post(`${URL}/addresses`).send({
    name: 'Priya Sharma',
    phone: '9876543210',
    pincode: '452001',
    line1: '12, Rose Villa',
    line2: 'MG Road',
    city: 'Indore',
    state: 'Madhya Pradesh',
  });
  return { agent, addressId: saved.body.data[0].id };
}

async function place(
  agent,
  addressId,
  paymentMethod = 'cod',
  items = [{ slug: 'silk-saree', size: 'M', quantity: 2 }],
) {
  const q = await agent.post(`${URL}/checkout/quote`).send({ items });
  const res = await agent
    .post(`${URL}/orders`)
    .set('Idempotency-Key', newKey())
    .send({
      items,
      addressId,
      paymentMethod,
      expectedTotal: q.body.data.totals.total + (paymentMethod === 'cod' ? q.body.data.cod.fee : 0),
    });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return res.body.data;
}

const bell = async (agent) => (await agent.get(BELL)).body.data;

let razorpay;
beforeEach(async () => {
  razorpay = fakeRazorpay();
  await Category.create({
    _id: 'sarees',
    label: 'Sarees',
    labelKey: 'sarees',
    group: 'Ethnic',
    sizeSet: 'apparel',
    position: 1,
  });
  await Product.create({
    name: 'silk saree',
    slug: 'silk-saree',
    category: 'sarees',
    status: 'active',
    images: [photo('silk', 'products')],
    price: 3000,
    mrp: 3000,
    sizes: [{ size: 'M', stock: 9 }],
  });
  await Product.create({
    name: 'few kurta',
    slug: 'few-kurta',
    category: 'sarees',
    status: 'active',
    images: [photo('few', 'products')],
    price: 900,
    mrp: 900,
    sizes: [{ size: 'M', stock: 4 }],
  });
});
afterEach(() => razorpay.restore());

describe('the bell in the admin', () => {
  it('rings for a new order, for everyone who handles orders, each reading their own', async () => {
    const owner = await signedIn(await addMember());
    const staff = await signedIn(await addMember({ email: 'staff@shop.test', role: 'staff' }));
    const { agent, addressId } = await shopper();
    const order = await place(agent, addressId);

    const seen = await until(async () => {
      const data = await bell(owner);
      return data.unread === 1 && data;
    });
    expect(seen.items[0]).toMatchObject({
      type: 'order_placed',
      order: { number: order.number },
      data: { customer: 'Priya Sharma', city: 'Indore', total: 6049, method: 'cod', items: 2 },
      read: false,
    });
    // No address, email or phone in the bell.
    expect(JSON.stringify(seen)).not.toMatch(/9876543210|priya@mail\.test|Rose Villa/);

    const after = (await owner.post(`${BELL}/read`).send({ ids: [seen.items[0].id] })).body.data;
    expect(after.unread).toBe(0);
    expect(after.items[0].read).toBe(true);
    expect((await bell(staff)).unread).toBe(1);
  });

  it('tells the team when a shopper cancels', async () => {
    const owner = await signedIn(await addMember());
    const { agent, addressId } = await shopper();
    const order = await place(agent, addressId);
    await agent.post(`${URL}/orders/${order.number}/cancel`).send({ reason: 'changed_mind' });
    const data = await until(async () => {
      const d = await bell(owner);
      return d.items.length === 2 && d;
    });
    expect(data.items.map((n) => n.type)).toEqual(['order_cancelled', 'order_placed']);
    const all = (await owner.post(`${BELL}/read`).send({})).body.data;
    expect(all.unread).toBe(0);
  });

  it('stays quiet for an online order until it is paid', async () => {
    const owner = await signedIn(await addMember());
    const { agent, addressId } = await shopper();
    const order = await place(agent, addressId, 'online');
    await sleep(80);
    expect((await bell(owner)).unread).toBe(0);

    const answer = razorpay.pay(order.checkout.gatewayOrderId);
    await agent.post(`${URL}/orders/${order.number}/payment/verify`).send({
      paymentId: answer.paymentId,
      gatewayOrderId: answer.gatewayOrderId,
      signature: answer.signature,
    });
    const data = await until(async () => {
      const d = await bell(owner);
      return d.unread === 1 && d;
    });
    expect(data.items[0]).toMatchObject({ type: 'order_placed', data: { method: 'online' } });
  });

  it('is only for the team, and each sees what their role may handle', async () => {
    expect((await request(app).get(BELL).set('Origin', ADMIN_ORIGIN)).status).toBe(401);
    const owner = await signedIn(await addMember());
    await Notification.create({ type: 'refund_failed', permission: 'settings.manage' });
    const staff = await signedIn(await addMember({ email: 'staff@shop.test', role: 'staff' }));
    expect((await bell(owner)).unread).toBe(1);
    expect((await bell(staff)).unread).toBe(0);
    const bad = await owner.post(`${BELL}/read`).send({ ids: ['not-an-id'] });
    expect(bad.status).toBe(422);
  });

  it('warns once when a size runs low, and again when it sells out', async () => {
    const owner = await signedIn(await addMember());
    const staff = await signedIn(await addMember({ email: 'staff@shop.test', role: 'staff' }));
    const { agent, addressId } = await shopper();
    const few = (quantity) => [{ slug: 'few-kurta', size: 'M', quantity }];
    const stockNotes = async (who) =>
      (await bell(who)).items.filter((n) => n.type.startsWith('stock_'));

    await place(agent, addressId, 'cod', few(2)); // 4 → 2: low
    await place(agent, addressId, 'cod', few(1)); // 2 → 1: already low, quiet
    await place(agent, addressId, 'cod', few(1)); // 1 → 0: sold out
    const notes = await until(async () => {
      const list = await stockNotes(owner);
      return list.length === 2 && list;
    });
    await sleep(80);
    expect(await stockNotes(owner)).toHaveLength(2);
    expect(notes.map((n) => [n.type, n.product.stock])).toEqual([
      ['stock_out', 0],
      ['stock_low', 2],
    ]);
    expect(notes[0].product).toMatchObject({ name: 'few kurta', size: 'M' });
    // Staff do not manage products.
    expect(await stockNotes(staff)).toHaveLength(0);
  });

  it('clears notifications from my own list only', async () => {
    const owner = await signedIn(await addMember());
    const manager = await signedIn(await addMember({ email: 'm@shop.test', role: 'manager' }));
    const { agent, addressId } = await shopper();
    await place(agent, addressId);
    await place(agent, addressId);
    const list = await until(async () => {
      const d = await bell(owner);
      return d.items.length === 2 && d;
    });
    const one = (await owner.post(`${BELL}/dismiss`).send({ ids: [list.items[0].id] })).body.data;
    expect(one.items).toHaveLength(1);
    expect(one.unread).toBe(1);
    const none = (await owner.post(`${BELL}/dismiss`).send({})).body.data;
    expect(none).toEqual({ items: [], unread: 0 });
    expect((await bell(manager)).items).toHaveLength(2);
  });
});
