import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/config/settings.js';
import { Customer } from '../src/modules/account/customer.model.js';
import { Category } from '../src/modules/catalog/category.model.js';
import { Product } from '../src/modules/catalog/product.model.js';
import { Coupon } from '../src/modules/coupons/coupon.model.js';
import { Order } from '../src/modules/orders/order.model.js';
import { Settings } from '../src/modules/settings/settings.model.js';
import { clearOutbox, outbox } from '../src/services/email/index.js';
import { addMember, app, photo, signedIn } from './helpers/admin.js';

const URL = '/api/v1/account';
const SHOP_ORIGIN = 'http://localhost:5173';
const shop = () => request.agent(app).set('Origin', SHOP_ORIGIN);
const codeOf = (res) => res.body.error?.code;
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
let keySeq = 0;
const newKey = () => `test-checkout-key-${Date.now()}-${(keySeq += 1)}`;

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

/** A signed-up shopper with a saved address; email confirmed unless told otherwise. */
async function shopper({ email = 'priya@mail.test', confirmed = true } = {}) {
  const agent = shop();
  const res = await agent
    .post(`${URL}/register`)
    .send({ name: 'Priya Sharma', email, password: 'mera naya saree' });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  if (confirmed) await Customer.updateOne({ email }, { emailVerifiedAt: new Date() });
  const saved = await agent.post(`${URL}/addresses`).send(ADDRESS);
  return { agent, addressId: saved.body.data[0].id };
}

const bag = (lines) => lines.map(([slug, quantity = 1, size = 'M']) => ({ slug, size, quantity }));

async function quote(agent, items, couponCode) {
  const res = await agent.post(`${URL}/checkout/quote`).send({ items, couponCode });
  if (res.status !== 200) throw new Error(JSON.stringify(res.body));
  return res.body.data;
}

/** Quotes, then places a COD order for exactly that total. */
async function order(agent, addressId, items, { couponCode, key = newKey(), method = 'cod' } = {}) {
  const priced = await quote(agent, items, couponCode);
  return agent
    .post(`${URL}/orders`)
    .set('Idempotency-Key', key)
    .send({
      items,
      couponCode,
      addressId,
      paymentMethod: method,
      expectedTotal: priced.totals.total + (method === 'cod' ? priced.cod.fee : 0),
    });
}

const stockOf = async (slug, size = 'M') =>
  (await Product.findOne({ slug }).lean()).sizes.find((s) => s.size === size).stock;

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
  const product = (slug, price, mrp, stock, extra = {}) =>
    Product.create({
      name: slug.replaceAll('-', ' '),
      slug,
      category: 'sarees',
      status: 'active',
      images: [photo(slug, 'products')],
      price,
      mrp,
      sizes: [
        { size: 'M', stock },
        { size: 'L', stock: 0 },
      ],
      ...extra,
    });
  await product('silk-saree', 3000, 4000, 5);
  await product('cotton-kurta', 600, 800, 3);
  await product('last-piece', 1500, 1500, 1);
  await product('draft-dress', 900, 900, 5, { status: 'draft' });
});

describe('checkout quote', () => {
  it('prices from the database, never from the browser', async () => {
    const { agent } = await shopper();
    const res = await agent.post(`${URL}/checkout/quote`).send({
      items: [{ slug: 'silk-saree', size: 'M', quantity: 2, price: 1 }],
    });
    expect(res.status).toBe(200);
    const q = res.body.data;
    expect(q.ok).toBe(true);
    expect(q.lines[0]).toMatchObject({ name: 'silk saree', price: 3000, mrp: 4000, gstRate: 18 });
    expect(q.totals).toMatchObject({
      count: 2,
      mrp: 8000,
      subtotal: 6000,
      shipping: 0,
      total: 6000,
    });
    expect(q.cod).toEqual({ available: true, reason: null, fee: 49 });
  });

  it('charges delivery under the free-delivery amount and uses 5% GST up to ₹2,500', async () => {
    const { agent } = await shopper();
    const q = await quote(agent, bag([['cotton-kurta']]));
    expect(q.lines[0].gstRate).toBe(5);
    expect(q.totals).toMatchObject({ subtotal: 600, shipping: 79, total: 679 });
  });

  it('marks lines it cannot sell and keeps them out of the money', async () => {
    const { agent } = await shopper();
    const q = await quote(agent, [
      ...bag([['silk-saree'], ['draft-dress'], ['nope'], ['last-piece', 2]]),
      { slug: 'silk-saree', size: 'L', quantity: 1 },
    ]);
    expect(q.ok).toBe(false);
    expect(q.lines.map((l) => l.problem)).toEqual([
      null,
      'unavailable',
      'unavailable',
      'short',
      'out_of_stock',
    ]);
    expect(q.lines[3].available).toBe(1);
    expect(q.totals.subtotal).toBe(3000);
  });

  it('marks a colour the product no longer has, without failing the whole bag', async () => {
    await Product.updateOne({ slug: 'silk-saree' }, { colors: ['Maroon'] });
    const { agent } = await shopper();
    const q = await quote(agent, [
      { slug: 'silk-saree', size: 'M', quantity: 1, color: 'Maroon' },
      { slug: 'silk-saree', size: 'M', quantity: 1, color: 'Sky Blue' },
    ]);
    expect(q.lines.map((l) => l.problem)).toEqual([null, 'unavailable']);
  });

  it('merges the same piece added twice', async () => {
    const { agent } = await shopper();
    const q = await quote(agent, bag([['silk-saree'], ['silk-saree', 2]]));
    expect(q.lines).toHaveLength(1);
    expect(q.lines[0].quantity).toBe(3);
  });

  it('says why Cash on Delivery is not offered', async () => {
    const { agent } = await shopper({ confirmed: false });
    const q = await quote(agent, bag([['silk-saree']]));
    expect(q.cod).toEqual({
      available: false,
      reason: { code: 'COD_EMAIL_UNCONFIRMED' },
      fee: 49,
    });

    const confirmed = await shopper({ email: 'big@mail.test' });
    await Product.updateOne({ slug: 'silk-saree' }, { 'sizes.0.stock': 10 });
    const big = await quote(confirmed.agent, bag([['silk-saree', 4]]));
    expect(big.cod.reason).toEqual({ code: 'COD_LIMIT', params: { limit: 10000 } });
  });

  it('needs a signed-in shopper on the shop website', async () => {
    const res = await shop()
      .post(`${URL}/checkout/quote`)
      .send({ items: bag([['silk-saree']]) });
    expect(res.status).toBe(401);
    const other = await request(app)
      .post(`${URL}/checkout/quote`)
      .set('Origin', 'https://evil.test')
      .send({ items: bag([['silk-saree']]) });
    expect(other.status).toBe(403);
  });
});

describe('placing an order', () => {
  it('saves a Cash on Delivery order, takes the stock and emails the shopper', async () => {
    const { agent, addressId } = await shopper();
    const res = await order(agent, addressId, bag([['silk-saree', 2], ['cotton-kurta']]));
    expect(res.status).toBe(201);
    const o = res.body.data;
    expect(o.number).toMatch(/^VS\d{10}$/);
    expect(o).toMatchObject({
      status: 'placed',
      payment: { method: 'cod', status: 'pending' },
      totals: { subtotal: 6600, shipping: 0, codFee: 49, total: 6649 },
      address: { city: 'Indore', pincode: '452001' },
      canCancel: true,
    });
    expect(o.items).toHaveLength(2);
    expect(o.estimatedDelivery.from).toBeTruthy();
    expect(o.history).toEqual([{ status: 'placed', at: expect.any(String), by: 'customer' }]);

    expect(await stockOf('silk-saree')).toBe(3);
    expect(await stockOf('cotton-kurta')).toBe(2);

    await tick();
    expect(outbox).toHaveLength(2); // the sign-up confirmation, then the order
    expect(outbox[1].subject).toContain(o.number);
    expect(outbox[1].text).toContain('₹6,649');
    expect(outbox[1].to).toBe('priya@mail.test');
  });

  it('keeps the order as sold even when the product changes later', async () => {
    const { agent, addressId } = await shopper();
    const { body } = await order(agent, addressId, bag([['silk-saree']]));
    await Product.updateOne({ slug: 'silk-saree' }, { name: 'Renamed', price: 9999 });
    const again = await agent.get(`${URL}/orders/${body.data.number}`);
    expect(again.body.data.items[0]).toMatchObject({ name: 'silk saree', price: 3000 });
  });

  it('makes one order however often the same checkout is sent', async () => {
    const { agent, addressId } = await shopper();
    const key = newKey();
    const first = await order(agent, addressId, bag([['silk-saree']]), { key });
    const again = await order(agent, addressId, bag([['silk-saree']]), { key });
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.data.number).toBe(first.body.data.number);
    expect(await Order.countDocuments()).toBe(1);
    expect(await stockOf('silk-saree')).toBe(4);
  });

  it('adds the Cash on Delivery charge to COD orders only, as set in Settings', async () => {
    const { agent, addressId } = await shopper();
    const items = bag([['silk-saree']]);
    const seen = await quote(agent, items);
    expect(seen.totals.total).toBe(3000);
    expect(seen.cod.fee).toBe(49);
    // The online price is not enough for COD: the charge must be in the total.
    const short = await agent
      .post(`${URL}/orders`)
      .set('Idempotency-Key', newKey())
      .send({ items, addressId, paymentMethod: 'cod', expectedTotal: 3000 });
    expect(codeOf(short)).toBe('PRICE_CHANGED');
    expect(short.body.error.params).toEqual({ total: 3049 });

    const placed = await order(agent, addressId, items);
    expect(placed.body.data.totals).toMatchObject({ codFee: 49, total: 3049 });

    // The owner sets it to 0: no charge any more.
    await Settings.updateOne(
      { _id: 'store' },
      { $set: { 'sections.shipping': { ...DEFAULT_SETTINGS.shipping, codFee: 0 } } },
      { upsert: true },
    );
    expect((await quote(agent, items)).cod.fee).toBe(0);
  });

  it('refuses a total the shopper did not see, with the fresh prices', async () => {
    const { agent, addressId } = await shopper();
    const items = bag([['silk-saree']]);
    const seen = await quote(agent, items);
    await Product.updateOne({ slug: 'silk-saree' }, { price: 3500, mrp: 4000 });
    const res = await agent
      .post(`${URL}/orders`)
      .set('Idempotency-Key', newKey())
      .send({ items, addressId, paymentMethod: 'cod', expectedTotal: seen.totals.total });
    expect(res.status).toBe(409);
    expect(codeOf(res)).toBe('PRICE_CHANGED');
    expect(res.body.error.details.quote.totals.total).toBe(3500);
    expect(await Order.countDocuments()).toBe(0);
    expect(await stockOf('silk-saree')).toBe(5);
  });

  it('refuses a bag that changed (sold out, taken off the store)', async () => {
    const { agent, addressId } = await shopper();
    const items = bag([['silk-saree'], ['last-piece']]);
    const seen = await quote(agent, items);
    await Product.updateOne({ slug: 'last-piece' }, { 'sizes.0.stock': 0 });
    const res = await agent
      .post(`${URL}/orders`)
      .set('Idempotency-Key', newKey())
      .send({ items, addressId, paymentMethod: 'cod', expectedTotal: seen.totals.total });
    expect(res.status).toBe(409);
    expect(codeOf(res)).toBe('BAG_CHANGED');
    expect(res.body.error.details.quote.lines[1].problem).toBe('out_of_stock');
    expect(await stockOf('silk-saree')).toBe(5);
  });

  it('sells the last piece once when two shoppers order it at the same moment', async () => {
    const a = await shopper({ email: 'a@mail.test' });
    const b = await shopper({ email: 'b@mail.test' });
    const items = bag([['last-piece']]);
    const results = await Promise.all([
      order(a.agent, a.addressId, items),
      order(b.agent, b.addressId, items),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await stockOf('last-piece')).toBe(0);
    expect(await Order.countDocuments()).toBe(1);
  });

  it('only allows Cash on Delivery by its rules', async () => {
    const unconfirmed = await shopper({ confirmed: false });
    const res = await order(unconfirmed.agent, unconfirmed.addressId, bag([['silk-saree']]));
    expect(res.status).toBe(422);
    expect(codeOf(res)).toBe('COD_EMAIL_UNCONFIRMED');

    expect(await Order.countDocuments()).toBe(0);
  });

  it('needs one of the shopper’s own addresses and a valid bag', async () => {
    const { agent } = await shopper();
    const other = await shopper({ email: 'other@mail.test' });
    const res = await order(agent, other.addressId, bag([['silk-saree']]));
    expect(codeOf(res)).toBe('ADDRESS_NOT_FOUND');

    const empty = await agent
      .post(`${URL}/orders`)
      .send({ items: [], addressId: other.addressId, paymentMethod: 'cod', expectedTotal: 0 });
    expect(empty.status).toBe(422);
    expect(codeOf(empty)).toBe('BAG_EMPTY');

    const tooMany = await agent.post(`${URL}/checkout/quote`).send({
      items: [{ slug: 'silk-saree', size: 'M', quantity: 11 }],
    });
    expect(codeOf(tooMany)).toBe('QUANTITY_MAX');
  });
});

describe('coupons at checkout', () => {
  const coupon = (extra) =>
    Coupon.create({ code: 'WELCOME10', type: 'percent', value: 10, maxDiscount: 500, ...extra });

  it('takes the discount and remembers the code', async () => {
    await coupon();
    const { agent, addressId } = await shopper();
    const res = await order(agent, addressId, bag([['silk-saree']]), { couponCode: 'welcome10' });
    expect(res.status).toBe(201);
    expect(res.body.data.totals).toMatchObject({ couponDiscount: 300, codFee: 49, total: 2749 });
    expect(res.body.data.coupon).toEqual({ code: 'WELCOME10', type: 'percent' });
  });

  it('caps a percent discount and gives free delivery codes', async () => {
    await coupon({ value: 50, maxDiscount: 200 });
    await Coupon.create({ code: 'FREESHIP', type: 'shipping', value: 0 });
    const { agent } = await shopper();
    const capped = await quote(agent, bag([['silk-saree']]), 'WELCOME10');
    expect(capped.totals.couponDiscount).toBe(200);
    const free = await quote(agent, bag([['cotton-kurta']]), 'FREESHIP');
    expect(free.totals).toMatchObject({ shipping: 0, total: 600 });
  });

  it('keeps "once per shopper" and "first order only"', async () => {
    await coupon({ oncePerCustomer: true });
    await Coupon.create({
      code: 'FIRST',
      type: 'flat',
      value: 100,
      firstOrderOnly: true,
      oncePerCustomer: false,
    });
    const { agent, addressId } = await shopper();
    expect(
      (await order(agent, addressId, bag([['silk-saree']]), { couponCode: 'WELCOME10' })).status,
    ).toBe(201);

    const again = await order(agent, addressId, bag([['silk-saree']]), { couponCode: 'WELCOME10' });
    expect(codeOf(again)).toBe('COUPON_ALREADY_USED');
    const first = await order(agent, addressId, bag([['silk-saree']]), { couponCode: 'FIRST' });
    expect(codeOf(first)).toBe('COUPON_FIRST_ORDER_ONLY');
  });

  it('stops a limited code at its limit, also when shoppers race for the last use', async () => {
    await coupon({ usageLimit: 1, oncePerCustomer: false });
    const a = await shopper({ email: 'a@mail.test' });
    const b = await shopper({ email: 'b@mail.test' });
    const results = await Promise.all([
      order(a.agent, a.addressId, bag([['silk-saree']]), { couponCode: 'WELCOME10' }),
      order(b.agent, b.addressId, bag([['silk-saree']]), { couponCode: 'WELCOME10' }),
    ]);
    const codes = results.map((r) => r.status);
    expect(codes.filter((s) => s === 201)).toHaveLength(1);
    expect(await Order.countDocuments({ 'coupon.code': 'WELCOME10' })).toBe(1);

    const later = await quote(a.agent, bag([['silk-saree']]), 'WELCOME10');
    expect(later.couponProblem).toEqual({ code: 'COUPON_USED_UP' });
    const bagList = await request(app).get('/api/v1/store/coupons');
    expect(bagList.body.data.map((c) => c.code)).not.toContain('WELCOME10');
  });

  it('refuses a code under its minimum order', async () => {
    await coupon({ minOrder: 5000 });
    const { agent, addressId } = await shopper();
    const res = await order(agent, addressId, bag([['silk-saree']]), { couponCode: 'WELCOME10' });
    expect(res.status).toBe(422);
    expect(codeOf(res)).toBe('COUPON_MIN_ORDER');
    expect(res.body.error.params).toEqual({ short: 2000, code: 'WELCOME10' });
  });
});

describe('my orders', () => {
  it('lists my orders newest first and hides other people’s', async () => {
    const me = await shopper();
    const other = await shopper({ email: 'other@mail.test' });
    const mine1 = await order(me.agent, me.addressId, bag([['silk-saree']]));
    const mine2 = await order(me.agent, me.addressId, bag([['cotton-kurta']]));
    const theirs = await order(other.agent, other.addressId, bag([['silk-saree']]));

    const list = await me.agent.get(`${URL}/orders`);
    expect(list.body.data.items.map((o) => o.number)).toEqual([
      mine2.body.data.number,
      mine1.body.data.number,
    ]);
    expect(list.body.data.pagination).toMatchObject({ page: 1, total: 2 });

    const peek = await me.agent.get(`${URL}/orders/${theirs.body.data.number}`);
    expect(peek.status).toBe(404);
    expect(codeOf(peek)).toBe('ORDER_NOT_FOUND');
  });

  it('cancels before shipping: stock back once, nothing charged, email sent', async () => {
    const { agent, addressId } = await shopper();
    const placed = await order(agent, addressId, bag([['silk-saree', 2]]));
    const { number } = placed.body.data;
    expect(await stockOf('silk-saree')).toBe(3);

    const res = await agent
      .post(`${URL}/orders/${number}/cancel`)
      .send({ reason: 'changed_mind', note: 'Ordered the wrong colour' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      status: 'cancelled',
      payment: { status: 'not_charged' },
      cancellation: { reason: 'changed_mind', by: 'customer' },
      canCancel: false,
    });
    expect(await stockOf('silk-saree')).toBe(5);

    const again = await agent.post(`${URL}/orders/${number}/cancel`).send({ reason: 'other' });
    expect(codeOf(again)).toBe('ORDER_ALREADY_CANCELLED');
    expect(await stockOf('silk-saree')).toBe(5);

    await tick();
    expect(outbox.at(-1).subject).toContain('cancelled');
  });

  it('cannot cancel once shipped, or someone else’s order', async () => {
    const { agent, addressId } = await shopper();
    const other = await shopper({ email: 'other@mail.test' });
    const { number } = (await order(agent, addressId, bag([['silk-saree']]))).body.data;

    const theirs = await other.agent
      .post(`${URL}/orders/${number}/cancel`)
      .send({ reason: 'other' });
    expect(theirs.status).toBe(404);

    await Order.updateOne({ number }, { status: 'shipped' });
    const late = await agent.post(`${URL}/orders/${number}/cancel`).send({ reason: 'other' });
    expect(late.status).toBe(409);
    expect(codeOf(late)).toBe('ORDER_NOT_CANCELLABLE');
    expect(await stockOf('silk-saree')).toBe(4);
  });

  it('a cancelled order frees the coupon and the product counts', async () => {
    await Coupon.create({ code: 'ONCE', type: 'flat', value: 100, oncePerCustomer: true });
    const { agent, addressId } = await shopper();
    const { number } = (
      await order(agent, addressId, bag([['silk-saree']]), { couponCode: 'ONCE' })
    ).body.data;
    await agent.post(`${URL}/orders/${number}/cancel`).send({ reason: 'changed_mind' });
    const again = await order(agent, addressId, bag([['silk-saree']]), { couponCode: 'ONCE' });
    expect(again.status).toBe(201);
  });
});

describe('tracking without signing in', () => {
  it('shows the progress for the right number and phone, without the address', async () => {
    const { agent, addressId } = await shopper();
    const { number } = (await order(agent, addressId, bag([['silk-saree']]))).body.data;

    const res = await request(app)
      .post('/api/v1/store/orders/track')
      .send({ number: ` #${number.toLowerCase()} `, phone: '+91 98765 43210' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      number,
      status: 'placed',
      shipTo: { name: 'Priya', city: 'Indore', pincode: '452001' },
    });
    const text = JSON.stringify(res.body.data);
    expect(text).not.toContain('Rose Villa');
    expect(text).not.toContain('priya@mail.test');
    expect(text).not.toContain('9876543210');
  });

  it('gives the same answer for a wrong phone and a wrong number', async () => {
    const { agent, addressId } = await shopper();
    const { number } = (await order(agent, addressId, bag([['silk-saree']]))).body.data;
    const wrongPhone = await request(app)
      .post('/api/v1/store/orders/track')
      .send({ number, phone: '9999999999' });
    const wrongNumber = await request(app)
      .post('/api/v1/store/orders/track')
      .send({ number: 'VS0000000000', phone: '9876543210' });
    expect(wrongPhone.status).toBe(404);
    expect(wrongNumber.body.error).toEqual(wrongPhone.body.error);
  });
});

describe('orders in the admin figures', () => {
  it('counts coupon use and keeps ordered products from being deleted', async () => {
    await Coupon.create({ code: 'SAVE', type: 'flat', value: 100, oncePerCustomer: false });
    const { agent, addressId } = await shopper();
    await order(agent, addressId, bag([['silk-saree', 2]]), { couponCode: 'SAVE' });

    const owner = await signedIn(await addMember());
    const coupons = await owner.get('/api/v1/admin/coupons');
    expect(coupons.body.data.items[0]).toMatchObject({ code: 'SAVE', used: 1, sales: 5949 });

    const product = await Product.findOne({ slug: 'silk-saree' });
    const products = await owner.get('/api/v1/admin/products');
    expect(products.body.data.items.find((p) => p.slug === 'silk-saree').sold30).toBe(2);
    const del = await owner.delete(`/api/v1/admin/products/${product._id}`);
    expect(codeOf(del)).toBe('PRODUCT_IN_ORDERS');
  });
});
