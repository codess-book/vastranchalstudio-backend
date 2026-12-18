import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { Customer } from '../src/modules/account/customer.model.js';
import { Activity } from '../src/modules/activity/activity.model.js';
import { Category } from '../src/modules/catalog/category.model.js';
import { Product } from '../src/modules/catalog/product.model.js';
import { Order } from '../src/modules/orders/order.model.js';
import { Settings } from '../src/modules/settings/settings.model.js';
import { addMember, app, photo, signedIn } from './helpers/admin.js';

const URL = '/api/v1/account';
const ADMIN = '/api/v1/admin/customers';
const DAY = 86_400_000;
const codeOf = (res) => res.body.error?.code;
let keySeq = 0;

async function shopper(email, name) {
  const agent = request.agent(app).set('Origin', 'http://localhost:5173');
  await agent.post(`${URL}/register`).send({ name, email, password: 'mera naya saree' });
  await Customer.updateOne({ email }, { emailVerifiedAt: new Date() });
  const saved = await agent.post(`${URL}/addresses`).send({
    name,
    phone: '9876543210',
    pincode: '452001',
    line1: '12, Rose Villa',
    line2: 'MG Road',
    city: 'Indore',
    state: 'Madhya Pradesh',
  });
  return { agent, addressId: saved.body.data[0].id };
}

async function buy({ agent, addressId }, quantity = 1) {
  const items = [{ slug: 'silk-saree', size: 'M', quantity }];
  const q = (await agent.post(`${URL}/checkout/quote`).send({ items })).body.data;
  const res = await agent
    .post(`${URL}/orders`)
    .set('Idempotency-Key', `cust-test-${(keySeq += 1)}-${Date.now()}`)
    .send({ items, addressId, paymentMethod: 'cod', expectedTotal: q.totals.total + q.cod.fee });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return res.body.data;
}

beforeEach(async () => {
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
    price: 4000,
    mrp: 4000,
    sizes: [{ size: 'M', stock: 50 }],
  });
});

describe('customers in the admin', () => {
  it('lists real customers with their orders, tabs and money for owners only', async () => {
    const priya = await shopper('priya@mail.test', 'Priya Sharma');
    const meera = await shopper('meera@mail.test', 'Meera Joshi');
    await buy(priya);
    await buy(priya);
    await buy(meera);
    // Meera joined long ago and has not ordered for months (straight in the
    // database: Mongoose never lets an update change createdAt).
    await Customer.collection.updateOne(
      { email: 'meera@mail.test' },
      { $set: { createdAt: new Date(Date.now() - 200 * DAY) } },
    );
    await Order.collection.updateMany(
      {},
      { $set: { createdAt: new Date(Date.now() - 120 * DAY) } },
    );
    await buy(priya);

    // A top customer here has spent ₹10,000 or more.
    await Settings.updateOne(
      { _id: 'store' },
      { $set: { 'sections.customers': { topSpend: 10_000 } } },
      { upsert: true },
    );
    const owner = await signedIn(await addMember());
    const res = await owner.get(`${ADMIN}?sort=spent`);
    expect(res.status).toBe(200);
    const { items, counts, pagination } = res.body.data;
    expect(pagination.total).toBe(2);
    expect(counts).toEqual({ all: 2, new: 1, repeat: 1, top: 1, quiet: 1 });
    expect(items[0]).toMatchObject({
      name: 'Priya Sharma',
      phone: '9876543210',
      city: 'Indore',
      orders: 3,
      spent: 3 * 4049, // with the ₹49 COD charge
      isRepeat: true,
      isTop: true,
      codOff: false,
    });
    expect(items[1]).toMatchObject({ name: 'Meera Joshi', isQuiet: true, isNew: false });

    // Search by name, email or the last digits of the phone.
    expect((await owner.get(`${ADMIN}?q=meera`)).body.data.items).toHaveLength(1);
    expect((await owner.get(`${ADMIN}?q=43210`)).body.data.items).toHaveLength(2);

    // Staff: no money, no "top" tab, no sorting by spend.
    const staff = await signedIn(await addMember({ email: 'staff@shop.test', role: 'staff' }));
    const forStaff = (await staff.get(`${ADMIN}?tab=top&sort=spent`)).body.data;
    expect(forStaff.tab).toBe('');
    expect(forStaff.sort).toBe('recent');
    expect(forStaff.counts.top).toBeUndefined();
    expect(forStaff.items[0].spent).toBeUndefined();
    expect(forStaff.items[0].isTop).toBeUndefined();

    // Export is for the owner only (everyone's phone in one file), and logged.
    expect(codeOf(await staff.get(`${ADMIN}/export`))).toBe('CUSTOMERS_EXPORT_OWNER_ONLY');
    const csv = await owner.get(`${ADMIN}/export`);
    expect(csv.body.data.rows[0][0]).toBe('Name');
    expect(csv.body.data.rows).toHaveLength(3);
    expect(await Activity.countDocuments({ action: 'customers.exported' })).toBe(1);
  });

  it('shows a profile with orders, sizes and notes, and turns COD off for checkout', async () => {
    const priya = await shopper('priya@mail.test', 'Priya Sharma');
    const order = await buy(priya, 2);
    const owner = await signedIn(await addMember());
    const id = String((await Customer.findOne({ email: 'priya@mail.test' }))._id);

    const profile = (await owner.get(`${ADMIN}/${id}`)).body.data;
    expect(profile).toMatchObject({
      name: 'Priya Sharma',
      email: 'priya@mail.test',
      emailConfirmed: true,
      codOff: null,
      stats: { orders: 1, cancelled: 0, returns: 0, spent: 8049, average: 8049 },
      sizes: [{ value: 'M', count: 2 }],
      categories: [{ value: 'Sarees', count: 2 }],
      addresses: [{ city: 'Indore', pincode: '452001', count: 1 }],
    });
    expect(profile.orders[0]).toMatchObject({
      number: order.number,
      units: 2,
      total: 8049,
      return: null,
    });

    expect(codeOf(await owner.post(`${ADMIN}/${id}/notes`).send({ text: ' ' }))).toBe('NOTE_EMPTY');
    const note = await owner
      .post(`${ADMIN}/${id}/notes`)
      .send({ text: 'Prefers a call after 6 pm' });
    expect(note.status).toBe(201);
    expect(note.body.data).toMatchObject({
      text: 'Prefers a call after 6 pm',
      by: { kind: 'admin' },
    });

    expect(codeOf(await owner.put(`${ADMIN}/${id}/cod`).send({ allowed: false }))).toBe(
      'REASON_REQUIRED',
    );
    const off = await owner.put(`${ADMIN}/${id}/cod`).send({ allowed: false, reason: 'refused' });
    expect(off.body.data).toEqual({ allowed: false });

    // Checkout now offers online payment only, and refuses a COD order.
    const items = [{ slug: 'silk-saree', size: 'M', quantity: 1 }];
    const q = (await priya.agent.post(`${URL}/checkout/quote`).send({ items })).body.data;
    expect(q.cod).toMatchObject({ available: false, reason: { code: 'COD_OFF_CUSTOMER' } });
    const refused = await priya.agent
      .post(`${URL}/orders`)
      .set('Idempotency-Key', `cust-test-off-${Date.now()}`)
      .send({
        items,
        addressId: priya.addressId,
        paymentMethod: 'cod',
        expectedTotal: q.totals.total + q.cod.fee,
      });
    expect(codeOf(refused)).toBe('COD_OFF_CUSTOMER');

    // The order page shows it too; and it can be turned back on.
    const orderId = String((await Order.findOne({ number: order.number }))._id);
    const shown = (await owner.get(`/api/v1/admin/orders/${orderId}`)).body.data;
    expect(shown.customerStats.codOff).toMatchObject({ reason: 'refused' });
    await owner.put(`${ADMIN}/${id}/cod`).send({ allowed: true });
    const again = (await priya.agent.post(`${URL}/checkout/quote`).send({ items })).body.data;
    expect(again.cod.available).toBe(true);

    const after = (await owner.get(`${ADMIN}/${id}`)).body.data;
    expect(after.notes).toHaveLength(1);
    expect(after.codOff).toBeNull();

    // Staff see the profile without money.
    const staff = await signedIn(await addMember({ email: 'staff@shop.test', role: 'staff' }));
    const forStaff = (await staff.get(`${ADMIN}/${id}`)).body.data;
    expect(forStaff.stats.spent).toBeUndefined();
    expect(forStaff.orders[0].total).toBeUndefined();
    expect((await staff.get(`${ADMIN}/000000000000000000000000`)).status).toBe(404);
  });
});
