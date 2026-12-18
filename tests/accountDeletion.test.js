import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { Customer } from '../src/modules/account/customer.model.js';
import { CustomerSession } from '../src/modules/account/customerSession.model.js';
import { Category } from '../src/modules/catalog/category.model.js';
import { Product } from '../src/modules/catalog/product.model.js';
import { Order } from '../src/modules/orders/order.model.js';
import { clearOutbox, outbox } from '../src/services/email/index.js';
import { addMember, app, photo, signedIn } from './helpers/admin.js';

const URL = '/api/v1/account';
const PASSWORD = 'mera naya saree';
const codeOf = (res) => res.body.error?.code;
const shop = () => request.agent(app).set('Origin', 'http://localhost:5173');

async function shopper(email = 'priya@mail.test') {
  const agent = shop();
  await agent.post(`${URL}/register`).send({ name: 'Priya Sharma', email, password: PASSWORD });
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

async function order({ agent, addressId }) {
  const items = [{ slug: 'silk-saree', size: 'M', quantity: 1 }];
  const q = (await agent.post(`${URL}/checkout/quote`).send({ items })).body.data;
  const res = await agent
    .post(`${URL}/orders`)
    .set('Idempotency-Key', `del-test-${Date.now()}`)
    .send({ items, addressId, paymentMethod: 'cod', expectedTotal: q.totals.total + q.cod.fee });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return res.body.data;
}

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
    name: 'silk saree',
    slug: 'silk-saree',
    category: 'sarees',
    status: 'active',
    images: [photo('silk', 'products')],
    price: 3000,
    mrp: 3000,
    sizes: [{ size: 'M', stock: 9 }],
  });
});

describe('deleting an account', () => {
  it('needs the password, waits for open orders, then erases the person and keeps the orders', async () => {
    const priya = await shopper();
    const placed = await order(priya);

    expect(codeOf(await priya.agent.post(`${URL}/me/delete`).send({ password: 'wrong one' }))).toBe(
      'CURRENT_PASSWORD_WRONG',
    );
    expect(codeOf(await priya.agent.post(`${URL}/me/delete`).send({ password: PASSWORD }))).toBe(
      'DELETE_ORDER_OPEN',
    );

    // Delivered: nothing is owed any more.
    await Order.updateOne(
      { number: placed.number },
      { status: 'delivered', deliveredAt: new Date() },
    );
    clearOutbox();
    const res = await priya.agent.post(`${URL}/me/delete`).send({ password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ deleted: true });

    const gone = await Customer.findOne({ status: 'deleted' }).select('+passwordHash').lean();
    expect(gone).toMatchObject({ name: 'Deleted customer', addresses: [], wishlist: [] });
    expect(gone.email).toMatch(/@deleted\.invalid$/);
    expect(gone.passwordHash).toBeUndefined();
    expect(gone.phone).toBeUndefined();
    expect(await CustomerSession.countDocuments({ customer: gone._id })).toBe(0);

    // The order and its invoice details stay (tax law).
    const kept = await Order.findOne({ number: placed.number }).lean();
    expect(kept.address.city).toBe('Indore');

    // Signed out, can't sign in, and the email can start a new account.
    expect((await priya.agent.get(`${URL}/me`)).body.data.user).toBeNull();
    expect(
      (await shop().post(`${URL}/login`).send({ email: 'priya@mail.test', password: PASSWORD }))
        .status,
    ).toBe(401);
    const again = await shop()
      .post(`${URL}/register`)
      .send({ name: 'Priya S', email: 'priya@mail.test', password: PASSWORD });
    expect(again.status).toBe(201);

    // A goodbye email to the address they had, and the team no longer lists them.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(outbox.some((m) => m.to === 'priya@mail.test' && /deleted/.test(m.subject))).toBe(true);
    const owner = await signedIn(await addMember());
    const list = (await owner.get('/api/v1/admin/customers')).body.data;
    expect(list.items.map((c) => c.name)).toEqual(['Priya S']);
  });
});
