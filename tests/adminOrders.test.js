import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/config/settings.js';
import { Activity } from '../src/modules/activity/activity.model.js';
import { Customer } from '../src/modules/account/customer.model.js';
import { Category } from '../src/modules/catalog/category.model.js';
import { Product } from '../src/modules/catalog/product.model.js';
import { financialYear } from '../src/modules/orders/invoice.service.js';
import { Order } from '../src/modules/orders/order.model.js';
import { Settings } from '../src/modules/settings/settings.model.js';
import { clearOutbox, outbox } from '../src/services/email/index.js';
import { addMember, app, photo, signedIn } from './helpers/admin.js';

const ADMIN = '/api/v1/admin';
const ACCOUNT = '/api/v1/account';
const shop = () => request.agent(app).set('Origin', 'http://localhost:5173');
const codeOf = (res) => res.body.error?.code;
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
let keySeq = 0;

const ADDRESS = {
  name: 'Priya Sharma',
  phone: '9876543210',
  pincode: '452001',
  line1: '12, Rose Villa',
  line2: 'MG Road',
  city: 'Indore',
  state: 'Madhya Pradesh',
  type: 'home',
};

async function shopper({ email = 'priya@mail.test', name = 'Priya Sharma', phone } = {}) {
  const agent = shop();
  await agent.post(`${ACCOUNT}/register`).send({ name, email, password: 'mera naya saree' });
  await Customer.updateOne({ email }, { emailVerifiedAt: new Date() });
  const saved = await agent
    .post(`${ACCOUNT}/addresses`)
    .send({ ...ADDRESS, name, ...(phone && { phone }) });
  return { agent, addressId: saved.body.data[0].id };
}

/** A COD order placed through the shop, as a shopper would. */
async function placeOrder({ agent, addressId }, lines = [['silk-saree', 1]]) {
  const items = lines.map(([slug, quantity]) => ({ slug, size: 'M', quantity }));
  const quote = await agent.post(`${ACCOUNT}/checkout/quote`).send({ items });
  const res = await agent
    .post(`${ACCOUNT}/orders`)
    .set('Idempotency-Key', `admin-test-key-${(keySeq += 1)}-${Date.now()}`)
    .send({
      items,
      addressId,
      paymentMethod: 'cod',
      // COD adds its charge to the total the shopper sees.
      expectedTotal: quote.body.data.totals.total + quote.body.data.cod.fee,
    });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return Order.findOne({ number: res.body.data.number });
}

const stockOf = async (slug) =>
  (await Product.findOne({ slug }).lean()).sizes.find((s) => s.size === 'M').stock;

const team = async (role = 'super_admin', email = `${role}@shop.test`) =>
  signedIn(await addMember({ role, email, name: `${role} Person` }));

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
  for (const [slug, price, stock] of [
    ['silk-saree', 6000, 10],
    ['cotton-kurta', 600, 10],
  ]) {
    await Product.create({
      name: slug.replace('-', ' '),
      slug,
      category: 'sarees',
      status: 'active',
      images: [photo(slug, 'products')],
      price,
      mrp: price,
      sizes: [{ size: 'M', stock }],
    });
  }
});

describe('admin orders list', () => {
  it('shows the work queues with counts, oldest first, and needs a team sign-in', async () => {
    const priya = await shopper();
    const first = await placeOrder(priya);
    const second = await placeOrder(priya, [['cotton-kurta', 2]]);
    await Order.updateOne({ _id: second._id }, { status: 'confirmed' });

    expect((await request(app).get(`${ADMIN}/orders`)).status).toBe(401);
    const owner = await team();
    const res = await owner.get(`${ADMIN}/orders`);
    expect(res.status).toBe(200);
    const { items, counts, pagination } = res.body.data;
    expect(items.map((o) => o.number)).toEqual([first.number]);
    expect(items[0]).toMatchObject({
      customer: 'Priya Sharma',
      phone: '9876543210',
      city: 'Indore',
      units: 1,
      total: 6049, // ₹6,000 + ₹49 Cash on Delivery charge
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      status: 'placed',
    });
    expect(counts).toMatchObject({ placed: 1, confirmed: 1, all: 2, transit: 0 });
    expect(pagination.total).toBe(1);

    const all = await owner.get(`${ADMIN}/orders?status=`);
    expect(all.body.data.items.map((o) => o.number)).toEqual([second.number, first.number]);
  });

  it('finds orders by number, phone, name or coupon, treating the text as text', async () => {
    const priya = await shopper();
    const ravi = await shopper({
      email: 'ravi@mail.test',
      name: 'Ravi Kumar',
      phone: '9123456780',
    });
    const p = await placeOrder(priya);
    const r = await placeOrder(ravi);
    const owner = await team();
    const find = async (q) =>
      (await owner.get(`${ADMIN}/orders`).query({ status: '', q })).body.data.items.map(
        (o) => o.number,
      );

    expect(await find(p.number.toLowerCase())).toEqual([p.number]);
    expect(await find(`#${r.number}`)).toEqual([r.number]);
    expect(await find('+91 91234 56780')).toEqual([r.number]);
    expect(await find('ravi')).toEqual([r.number]);
    expect(await find('.*')).toEqual([]);
    expect(await find('{"$gt":""}')).toEqual([]);
  });

  it('hides orders still waiting for an online payment', async () => {
    const priya = await shopper();
    const o = await placeOrder(priya);
    await Order.updateOne({ _id: o._id }, { status: 'pending_payment' });
    const owner = await team();
    const res = await owner.get(`${ADMIN}/orders?status=`);
    expect(res.body.data.items).toEqual([]);
    expect((await owner.get(`${ADMIN}/orders/${o._id}`)).status).toBe(404);
  });
});

describe('tax invoices', () => {
  it('numbers invoices one after another in the financial year, when the parcel ships', async () => {
    const priya = await shopper();
    const a = await placeOrder(priya);
    const b = await placeOrder(priya);
    const owner = await team();
    const ship = async (order) => {
      for (const to of ['confirmed', 'packed']) {
        await owner.post(`${ADMIN}/orders/${order._id}/status`).send({ to });
      }
      return owner
        .post(`${ADMIN}/orders/${order._id}/status`)
        .send({ to: 'shipped', courier: 'Delhivery', trackingId: 'DL123456' });
    };
    expect((await owner.get(`${ADMIN}/orders/${a._id}`)).body.data.invoice).toBeNull();
    const fy = financialYear().label;
    const first = (await ship(b)).body.data.invoice;
    const second = (await ship(a)).body.data.invoice;
    expect(first.number).toBe(`VS/${fy}/00001`);
    expect(second.number).toBe(`VS/${fy}/00002`);
    expect(first.seller).toMatchObject({ name: expect.any(String) });
    // Moving on later never changes the number; the shopper sees the same one.
    await owner.post(`${ADMIN}/orders/${b._id}/status`).send({ to: 'out_for_delivery' });
    const mine = await priya.agent.get(`${ACCOUNT}/orders/${b.number}`);
    expect(mine.body.data.invoice.number).toBe(`VS/${fy}/00001`);
  });

  it('starts a new series each April (Indian financial year)', () => {
    expect(financialYear(new Date('2026-12-18T10:00:00Z')).label).toBe('26-27');
    expect(financialYear(new Date('2027-03-31T19:00:00Z')).label).toBe('27-28'); // 00:30 on 1 April in India
    expect(financialYear(new Date('2027-03-31T10:00:00Z')).label).toBe('26-27');
  });
});

describe('moving an order along', () => {
  it('goes step by step, emails the shopper at the steps they care about', async () => {
    const priya = await shopper();
    const order = await placeOrder(priya);
    const owner = await team();
    const move = (to, extra = {}) =>
      owner.post(`${ADMIN}/orders/${order._id}/status`).send({ to, ...extra });

    expect(codeOf(await move('packed'))).toBe('ORDER_ALREADY_UPDATED');
    expect((await move('confirmed')).status).toBe(200);
    expect((await move('packed')).status).toBe(200);

    const noTracking = await move('shipped', { courier: 'Delhivery' });
    expect(noTracking.status).toBe(422);
    expect(codeOf(noTracking)).toBe('TRACKING_REQUIRED');
    expect(codeOf(await move('shipped', { courier: 'Delhivery', trackingId: '<b>' }))).toBe(
      'TRACKING_INVALID',
    );

    clearOutbox();
    const shipped = await move('shipped', { courier: 'Delhivery', trackingId: 'ab 1234 5678' });
    expect(shipped.body.data).toMatchObject({
      status: 'shipped',
      courier: { name: 'Delhivery', trackingId: 'AB 1234 5678' },
    });
    await tick();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe('priya@mail.test');
    expect(outbox[0].text).toContain('AB 1234 5678');

    // The shopper can't cancel once it has left.
    const late = await priya.agent
      .post(`${ACCOUNT}/orders/${order.number}/cancel`)
      .send({ reason: 'other' });
    expect(codeOf(late)).toBe('ORDER_NOT_CANCELLABLE');

    await move('out_for_delivery');
    const delivered = await move('delivered');
    expect(delivered.body.data).toMatchObject({
      status: 'delivered',
      paymentStatus: 'paid',
      paidAt: expect.any(String),
      deliveredAt: expect.any(String),
    });
    expect(delivered.body.data.history.map((h) => h.status)).toEqual([
      'placed',
      'confirmed',
      'packed',
      'shipped',
      'out_for_delivery',
      'delivered',
    ]);
    expect(delivered.body.data.history[1].by).toEqual({
      kind: 'admin',
      name: 'super_admin Person',
      role: 'super_admin',
    });
    expect(codeOf(await move('delivered'))).toBe('ORDER_ALREADY_UPDATED');

    // The shopper's own page shows the same journey, without the team's names.
    const mine = await priya.agent.get(`${ACCOUNT}/orders/${order.number}`);
    expect(mine.body.data.status).toBe('delivered');
    expect(JSON.stringify(mine.body.data)).not.toContain('super_admin Person');

    const log = await Activity.find({ 'target.id': order._id, action: 'order.status_changed' });
    expect(log).toHaveLength(5);
  });

  it('lets only one of two people confirm the same order', async () => {
    const order = await placeOrder(await shopper());
    const owner = await team();
    const manager = await team('manager');
    const results = await Promise.all([
      owner.post(`${ADMIN}/orders/${order._id}/status`).send({ to: 'confirmed' }),
      manager.post(`${ADMIN}/orders/${order._id}/status`).send({ to: 'confirmed' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const saved = await Order.findById(order._id);
    expect(saved.history.filter((h) => h.status === 'confirmed')).toHaveLength(1);
  });

  it('moves several at once, skipping ones that already moved; shipping is one by one', async () => {
    const priya = await shopper();
    const a = await placeOrder(priya);
    const b = await placeOrder(priya);
    const c = await placeOrder(priya);
    await Order.updateOne({ _id: c._id }, { status: 'confirmed' });
    const staff = await team('staff');

    const res = await staff
      .post(`${ADMIN}/orders/status`)
      .send({ ids: [a._id, b._id, c._id].map(String), to: 'confirmed' });
    expect(res.body.data).toEqual({ done: 2, skipped: 1 });

    const ship = await staff
      .post(`${ADMIN}/orders/status`)
      .send({ ids: [String(a._id)], to: 'shipped' });
    expect(codeOf(ship)).toBe('BULK_SHIP_NOT_ALLOWED');
  });
});

describe('the store cancels an order', () => {
  it('puts the pieces back, marks nothing charged and tells the shopper', async () => {
    const order = await placeOrder(await shopper(), [['cotton-kurta', 2]]);
    expect(await stockOf('cotton-kurta')).toBe(8);
    const owner = await team();
    clearOutbox();

    const res = await owner
      .post(`${ADMIN}/orders/${order._id}/cancel`)
      .send({ reason: 'unreachable', note: 'Called twice' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      status: 'cancelled',
      paymentStatus: 'not_charged',
      cancel: { by: 'store', reason: 'unreachable', note: 'Called twice', restocked: true },
    });
    expect(await stockOf('cotton-kurta')).toBe(10);
    await tick();
    expect(outbox[0].subject).toContain('cancelled');

    const again = await owner.post(`${ADMIN}/orders/${order._id}/cancel`).send({ reason: 'other' });
    expect(codeOf(again)).toBe('ORDER_ALREADY_CANCELLED');
    expect(await stockOf('cotton-kurta')).toBe(10);
  });

  it('closes a parcel that came back, but only after it shipped and with its own reason', async () => {
    const priya = await shopper();
    const order = await placeOrder(priya);
    const owner = await team();
    const close = (reason, extra = {}) =>
      owner.post(`${ADMIN}/orders/${order._id}/cancel`).send({ reason, ...extra });
    expect(codeOf(await close('refused'))).toBe('ORDER_CANT_CANCEL');

    await Order.updateOne({ _id: order._id }, { status: 'out_for_delivery' });
    expect(codeOf(await close('out_of_stock'))).toBe('ORDER_CANT_CANCEL');
    clearOutbox();
    const res = await close('refused', { note: 'Did not open the door' });
    expect(res.body.data).toMatchObject({
      status: 'cancelled',
      paymentStatus: 'not_charged',
      cancel: { reason: 'refused', restocked: true },
    });
    expect(await stockOf('silk-saree')).toBe(10);
    await tick();
    expect(outbox[0].subject).toContain('could not be delivered');
    expect(outbox[0].text).toContain('You have not been charged');
    const mine = await priya.agent.get(`${ACCOUNT}/orders/${order.number}`);
    expect(mine.body.data.cancellation.reason).toBe('refused');
  });

  it('never tells the shopper the store’s own reason', async () => {
    const priya = await shopper();
    const order = await placeOrder(priya);
    const owner = await team();
    await owner
      .post(`${ADMIN}/orders/${order._id}/cancel`)
      .send({ reason: 'suspected_fake', note: 'Third time' });
    const mine = await priya.agent.get(`${ACCOUNT}/orders/${order.number}`);
    expect(mine.body.data.cancellation).toMatchObject({ reason: null, by: 'admin' });
    expect(JSON.stringify(mine.body.data)).not.toMatch(/suspected_fake|Third time/);
  });

  it('can keep the pieces off the shelf, and never cancels a shipped order', async () => {
    const priya = await shopper();
    const keep = await placeOrder(priya);
    const owner = await team();
    await owner
      .post(`${ADMIN}/orders/${keep._id}/cancel`)
      .send({ reason: 'out_of_stock', restock: false });
    expect(await stockOf('silk-saree')).toBe(9);

    const gone = await placeOrder(priya);
    await Order.updateOne({ _id: gone._id }, { status: 'shipped' });
    const res = await owner.post(`${ADMIN}/orders/${gone._id}/cancel`).send({ reason: 'other' });
    expect(res.status).toBe(409);
    expect(codeOf(res)).toBe('ORDER_CANT_CANCEL');
    expect(codeOf(await owner.post(`${ADMIN}/orders/${gone._id}/cancel`).send({}))).toBe(
      'CANCEL_REASON_REQUIRED',
    );
  });

  it('owes the refund on an order already paid', async () => {
    const order = await placeOrder(await shopper());
    await Order.updateOne({ _id: order._id }, { 'payment.status': 'paid' });
    const owner = await team();
    const res = await owner.post(`${ADMIN}/orders/${order._id}/cancel`).send({ reason: 'other' });
    expect(res.body.data.paymentStatus).toBe('refund_due');
  });
});

describe('order detail and notes', () => {
  it('keeps team notes away from the shopper, and money totals for reports only', async () => {
    const priya = await shopper();
    const order = await placeOrder(priya);
    await placeOrder(priya, [['cotton-kurta', 1]]);
    const owner = await team();
    const staff = await team('staff');

    const note = await staff
      .post(`${ADMIN}/orders/${order._id}/notes`)
      .send({ text: 'Customer wants delivery after 5 pm' });
    expect(note.status).toBe(201);
    expect(note.body.data).toMatchObject({
      text: 'Customer wants delivery after 5 pm',
      by: { kind: 'admin', role: 'staff' },
    });
    expect(codeOf(await staff.post(`${ADMIN}/orders/${order._id}/notes`).send({ text: ' ' }))).toBe(
      'NOTE_EMPTY',
    );

    const forOwner = (await owner.get(`${ADMIN}/orders/${order._id}`)).body.data;
    expect(forOwner.notes).toHaveLength(1);
    expect(forOwner.customer).toMatchObject({ name: 'Priya Sharma', email: 'priya@mail.test' });
    expect(forOwner.address.line1).toBe('12, Rose Villa');
    expect(forOwner.customerStats).toMatchObject({ orders: 2, spent: 6049 + 728 });

    const forStaff = (await staff.get(`${ADMIN}/orders/${order._id}`)).body.data;
    expect(forStaff.customerStats.spent).toBeUndefined();

    const mine = await priya.agent.get(`${ACCOUNT}/orders/${order.number}`);
    expect(JSON.stringify(mine.body.data)).not.toContain('after 5 pm');
  });
});

describe('the team hears about new orders', () => {
  it('emails the store address for every new order, once it is set', async () => {
    const priya = await shopper();
    await placeOrder(priya);
    await tick();
    expect(outbox.filter((m) => m.to === 'team@shop.test')).toHaveLength(0);

    await Settings.updateOne(
      { _id: 'store' },
      { $set: { 'sections.store': { ...DEFAULT_SETTINGS.store, email: 'team@shop.test' } } },
      { upsert: true },
    );
    const order = await placeOrder(priya);
    await tick();
    const alert = outbox.find((m) => m.to === 'team@shop.test');
    expect(alert.subject).toContain(order.number);
    expect(alert.subject).toContain('₹6,049');
    expect(alert.text).not.toContain('Rose Villa');
  });
});

describe('dashboard', () => {
  it('counts the work waiting and keeps sales figures for reports', async () => {
    const priya = await shopper();
    await placeOrder(priya);
    const packed = await placeOrder(priya, [['cotton-kurta', 1]]);
    await Order.updateOne({ _id: packed._id }, { status: 'packed' });

    const owner = await team();
    const res = await owner.get(`${ADMIN}/dashboard?range=today`);
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.attention).toMatchObject({ toConfirm: 1, toPack: 0, toShip: 1, bigCod: 1 });
    expect(d.kpis.orders[0]).toBe(2);
    expect(d.kpis.sales[0]).toBe(6049 + 728); // with the ₹49 COD charge
    expect(d.kpis.newCustomers[0]).toBe(1);
    expect(d.recentOrders).toHaveLength(2);
    expect(d.series.reduce((n, b) => n + b.orders, 0)).toBe(2);
    expect(d.topProducts[0]).toMatchObject({ slug: 'silk-saree', units: 1, revenue: 6000 });

    const staff = await team('staff');
    const forStaff = (await staff.get(`${ADMIN}/dashboard?range=7d`)).body.data;
    expect(forStaff.kpis.sales).toBeUndefined();
    expect(forStaff.series[0].sales).toBeUndefined();
    expect(forStaff.topProducts[0].revenue).toBeUndefined();
    expect(forStaff.categories).toEqual([]);
    expect(forStaff.attention.toConfirm).toBe(1);
  });
});
