import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Customer } from '../src/modules/account/customer.model.js';
import { Category } from '../src/modules/catalog/category.model.js';
import { Product } from '../src/modules/catalog/product.model.js';
import { Order } from '../src/modules/orders/order.model.js';
import { sweepPayments } from '../src/modules/payments/payment.service.js';
import { clearOutbox, outbox } from '../src/services/email/index.js';
import { addMember, app, photo, signedIn } from './helpers/admin.js';
import { fakeRazorpay } from './helpers/razorpay.js';

const URL = '/api/v1/account';
const WEBHOOK = '/api/v1/payments/razorpay/webhook';
const codeOf = (res) => res.body.error?.code;
const shop = () => request.agent(app).set('Origin', 'http://localhost:5173');
let keySeq = 0;
const newKey = () => `test-pay-key-${Date.now()}-${(keySeq += 1)}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits for work the server does after answering (emails, refunds). */
async function until(check, ms = 2000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out waiting');
    await sleep(20);
  }
}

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

async function shopper({ email = 'priya@mail.test', confirmed = true } = {}) {
  const agent = shop();
  const res = await agent
    .post(`${URL}/register`)
    .send({ name: 'Priya Sharma', email, password: 'mera naya saree' });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  if (confirmed) await Customer.updateOne({ email }, { emailVerifiedAt: new Date() });
  const saved = await agent.post(`${URL}/addresses`).send(ADDRESS);
  clearOutbox();
  return { agent, addressId: saved.body.data[0].id };
}

const bag = (slug = 'silk-saree', quantity = 1) => [{ slug, size: 'M', quantity }];

async function placeOnline(agent, addressId, items = bag(), key = newKey()) {
  const q = await agent.post(`${URL}/checkout/quote`).send({ items });
  return agent.post(`${URL}/orders`).set('Idempotency-Key', key).send({
    items,
    addressId,
    paymentMethod: 'online',
    expectedTotal: q.body.data.totals.total,
  });
}

const verify = (agent, number, answer) =>
  agent.post(`${URL}/orders/${number}/payment/verify`).send({
    paymentId: answer.paymentId,
    gatewayOrderId: answer.gatewayOrderId,
    signature: answer.signature,
  });

const sendWebhook = ({ raw, signature }) =>
  request(app)
    .post(WEBHOOK)
    .set('content-type', 'application/json')
    .set('x-razorpay-signature', signature)
    .send(raw);

const stockOf = async (slug = 'silk-saree') =>
  (await Product.findOne({ slug }).lean()).sizes.find((s) => s.size === 'M').stock;
const orderOf = (number) => Order.findOne({ number }).lean();
const subjects = () => outbox.map((m) => m.subject);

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
  for (const [slug, price, stock] of [
    ['silk-saree', 3000, 5],
    ['last-piece', 1500, 1],
  ]) {
    await Product.create({
      name: slug.replaceAll('-', ' '),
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

afterEach(() => razorpay.restore());

describe('paying online', () => {
  it('holds the stock and opens a Razorpay order for exactly the total', async () => {
    const { agent, addressId } = await shopper();
    const quote = await agent.post(`${URL}/checkout/quote`).send({ items: bag() });
    expect(quote.body.data.online).toEqual({ available: true });

    const res = await placeOnline(agent, addressId);
    expect(res.status).toBe(201);
    const { checkout, number, status } = res.body.data;
    expect(status).toBe('pending_payment');
    expect(checkout).toMatchObject({
      keyId: 'rzp_test_FakeKey1234',
      amount: 300000,
      currency: 'INR',
      orderNumber: number,
      prefill: { email: 'priya@mail.test' },
    });
    expect(JSON.stringify(res.body)).not.toContain('fake-razorpay-secret');

    const call = razorpay.calls.find((c) => c.path === '/orders');
    expect(call.body).toMatchObject({ amount: 300000, currency: 'INR', receipt: number });
    expect(call.auth).toBe(
      `Basic ${Buffer.from('rzp_test_FakeKey1234:fake-razorpay-secret').toString('base64')}`,
    );
    expect(await stockOf()).toBe(4);
    // Not an order yet: no emails, not in the shopper's list.
    await sleep(50);
    expect(outbox).toHaveLength(0);
    const mine = await agent.get(`${URL}/orders`);
    expect(mine.body.data.items).toHaveLength(0);
  });

  it('becomes a real order once Razorpay confirms the payment', async () => {
    await addMember();
    const { agent, addressId } = await shopper();
    const placed = await placeOnline(agent, addressId);
    const { number, checkout } = placed.body.data;

    const answer = razorpay.pay(checkout.gatewayOrderId, { method: 'card' });
    const res = await verify(agent, number, answer);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      status: 'placed',
      payment: { method: 'online', status: 'paid', channel: 'card' },
    });
    const saved = await orderOf(number);
    expect(saved.payment.gatewayPaymentId).toBe(answer.paymentId);
    expect(saved.holdUntil).toBeNull();
    await until(() => subjects().some((s) => s.includes('received')));

    // Telling us again (double tap, then the webhook) changes nothing.
    expect((await verify(agent, number, answer)).status).toBe(200);
    expect(
      (await sendWebhook(razorpay.webhook('payment.captured', { payment: answer.payment }))).status,
    ).toBe(200);
    await sleep(50);
    expect(subjects().filter((s) => s.includes('received'))).toHaveLength(1);
    expect(await stockOf()).toBe(4);
  });

  it('works for shoppers whose email is not confirmed yet (only COD needs that)', async () => {
    const { agent, addressId } = await shopper({ confirmed: false });
    const res = await placeOnline(agent, addressId);
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('pending_payment');
  });

  it('never trusts a forged answer or a payment of the wrong amount', async () => {
    const { agent, addressId } = await shopper();
    const { number, checkout } = (await placeOnline(agent, addressId)).body.data;

    const answer = razorpay.pay(checkout.gatewayOrderId);
    const forged = await verify(agent, number, { ...answer, signature: 'a'.repeat(64) });
    expect(forged.status).toBe(400);
    expect(codeOf(forged)).toBe('PAYMENT_NOT_VERIFIED');

    const cheap = razorpay.pay(checkout.gatewayOrderId, { amount: 100 });
    const res = await verify(agent, number, cheap);
    expect(codeOf(res)).toBe('PAYMENT_NOT_COMPLETE');
    expect((await orderOf(number)).status).toBe('pending_payment');

    // Someone else's order: not found.
    const other = await shopper({ email: 'other@mail.test' });
    expect((await verify(other.agent, number, answer)).status).toBe(404);
  });

  it('takes an authorized payment when the account does not capture by itself', async () => {
    const { agent, addressId } = await shopper();
    const { number, checkout } = (await placeOnline(agent, addressId)).body.data;
    const answer = razorpay.pay(checkout.gatewayOrderId, { status: 'authorized' });
    const res = await verify(agent, number, answer);
    expect(res.body.data.payment.status).toBe('paid');
    expect(razorpay.calls.some((c) => c.path.endsWith('/capture'))).toBe(true);
  });

  it('lets go of the stock when Razorpay is down, and the same checkout can try again', async () => {
    const { agent, addressId } = await shopper();
    const key = newKey();
    razorpay.down = true;
    const res = await placeOnline(agent, addressId, bag(), key);
    expect(res.status).toBe(502);
    expect(codeOf(res)).toBe('PAYMENT_GATEWAY_DOWN');
    expect(await stockOf()).toBe(5);
    expect((await Order.findOne().lean()).status).toBe('expired');

    razorpay.down = false;
    const again = await placeOnline(agent, addressId, bag(), key);
    expect(again.status).toBe(201);
    expect(again.body.data.checkout.gatewayOrderId).toMatch(/^order_/);
    expect(await stockOf()).toBe(4);
  });

  it('reopens the same payment after the window was closed', async () => {
    const { agent, addressId } = await shopper();
    const { number, checkout } = (await placeOnline(agent, addressId)).body.data;
    const again = await agent.post(`${URL}/orders/${number}/payment`);
    expect(again.status).toBe(200);
    expect(again.body.data.checkout.gatewayOrderId).toBe(checkout.gatewayOrderId);

    await verify(agent, number, razorpay.pay(checkout.gatewayOrderId));
    const paid = await agent.post(`${URL}/orders/${number}/payment`);
    expect(codeOf(paid)).toBe('ORDER_ALREADY_PAID');
  });

  it('frees the pieces of an unfinished payment when the shopper stops paying', async () => {
    const { agent, addressId } = await shopper();
    const first = (await placeOnline(agent, addressId, bag('last-piece'))).body.data;
    expect(await stockOf('last-piece')).toBe(0);
    // Closed Razorpay's window and chose to stop paying: the piece is back for them.
    const stop = await agent.post(`${URL}/orders/${first.number}/payment/cancel`);
    expect(stop.body.data).toEqual({ released: true, status: 'expired' });
    expect(await stockOf('last-piece')).toBe(1);
    const second = await placeOnline(agent, addressId, bag('last-piece'));
    expect(second.status).toBe(201);
    expect(await stockOf('last-piece')).toBe(0);

    // Paid already when they "stop": the payment wins, nothing is lost.
    const paying = second.body.data;
    razorpay.pay(paying.checkout.gatewayOrderId);
    const late = await agent.post(`${URL}/orders/${paying.number}/payment/cancel`);
    expect(late.body.data).toEqual({ released: false, status: 'placed' });
  });

  it('a new checkout lets go of an earlier unpaid one', async () => {
    const { agent, addressId } = await shopper();
    const first = (await placeOnline(agent, addressId)).body.data;
    await placeOnline(agent, addressId);
    expect((await orderOf(first.number)).status).toBe('expired');
    expect(await stockOf()).toBe(4);
  });
});

describe('the webhook', () => {
  it('refuses a body not signed with our secret', async () => {
    const hook = razorpay.webhook('payment.captured', { payment: { id: 'pay_x' } });
    const res = await sendWebhook({ raw: hook.raw, signature: 'b'.repeat(64) });
    expect(res.status).toBe(400);
    expect(codeOf(res)).toBe('WEBHOOK_SIGNATURE_INVALID');
    const tampered = await sendWebhook({
      raw: hook.raw.replace('pay_x', 'pay_y'),
      signature: hook.signature,
    });
    expect(tampered.status).toBe(400);
  });

  it('completes the order when the browser never came back', async () => {
    const { agent, addressId } = await shopper();
    const { number, checkout } = (await placeOnline(agent, addressId)).body.data;
    const { payment } = razorpay.pay(checkout.gatewayOrderId);
    const res = await sendWebhook(razorpay.webhook('order.paid', { payment, order: {} }));
    expect(res.status).toBe(200);
    expect((await orderOf(number)).status).toBe('placed');
  });
});

describe('the payment sweep', () => {
  it('gives back the stock of payments never made, and catches ones never reported', async () => {
    const a = await shopper();
    const b = await shopper({ email: 'b@mail.test' });
    const unpaid = (await placeOnline(a.agent, a.addressId)).body.data;
    const paid = (await placeOnline(b.agent, b.addressId)).body.data;
    razorpay.pay(paid.checkout.gatewayOrderId);
    expect(await stockOf()).toBe(3);

    const later = Date.now() + 31 * 60_000;
    const result = await sweepPayments({ now: later });
    expect(result).toMatchObject({ settled: 1, expired: 1 });
    expect((await orderOf(unpaid.number)).status).toBe('expired');
    expect((await orderOf(paid.number)).status).toBe('placed');
    expect(await stockOf()).toBe(4);
  });

  it('a payment after the hold takes the pieces again, or is refunded if they sold out', async () => {
    const a = await shopper();
    const late = (await placeOnline(a.agent, a.addressId, bag('last-piece'))).body.data;
    await sweepPayments({ now: Date.now() + 31 * 60_000 });
    expect(await stockOf('last-piece')).toBe(1);

    // Still there: the order comes back to life.
    const answer = razorpay.pay(late.checkout.gatewayOrderId);
    expect((await verify(a.agent, late.number, answer)).body.data.status).toBe('placed');
    expect(await stockOf('last-piece')).toBe(0);

    // Sold out meanwhile: no order, every rupee back, and an email saying so.
    await Product.updateOne({ slug: 'last-piece' }, { $set: { 'sizes.0.stock': 1 } });
    const b = await shopper({ email: 'b@mail.test' });
    const missed = (await placeOnline(b.agent, b.addressId, bag('last-piece'))).body.data;
    await sweepPayments({ now: Date.now() + 31 * 60_000 });
    await Product.updateOne({ slug: 'last-piece' }, { $set: { 'sizes.0.stock': 0 } });
    const res = await verify(b.agent, missed.number, razorpay.pay(missed.checkout.gatewayOrderId));
    expect(codeOf(res)).toBe('PAYMENT_REFUNDED_SOLD_OUT');
    const saved = await orderOf(missed.number);
    expect(saved.status).toBe('expired');
    expect(saved.payment.status).toBe('refunded');
    expect(razorpay.refunds.at(-1)).toMatchObject({ amount: 150000, receipt: missed.number });
    await until(() => subjects().some((s) => s.includes('is being refunded')));
  });
});

describe('refunds', () => {
  async function paidOrder(email = 'priya@mail.test') {
    const { agent, addressId } = await shopper({ email });
    const { number, checkout } = (await placeOnline(agent, addressId)).body.data;
    await verify(agent, number, razorpay.pay(checkout.gatewayOrderId));
    return { agent, number };
  }

  it('lets the team record a refund they sent another way, once Razorpay refused it', async () => {
    const owner = await signedIn(await addMember());
    const { number } = await paidOrder();
    const { _id } = await orderOf(number);
    razorpay.refundFails = true;
    await owner.post(`/api/v1/admin/orders/${_id}/cancel`).send({ reason: 'out_of_stock' });
    await until(async () => (await orderOf(number)).payment.refund.status === 'failed');

    const shown = (await owner.get(`/api/v1/admin/orders/${_id}`)).body.data;
    expect(shown).toMatchObject({
      paymentStatus: 'refund_due',
      refund: { status: 'failed', attempts: 1, outside: false },
    });
    const done = await owner
      .post(`/api/v1/admin/orders/${_id}/refunded-outside`)
      .send({ reference: 'utr-4123456789' });
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({
      paymentStatus: 'refunded',
      refundRef: 'UTR-4123456789',
      refund: { status: 'processed', outside: true },
    });
    razorpay.refundFails = false;
    await sweepPayments();
    expect(razorpay.refunds).toHaveLength(0);
    const again = await owner
      .post(`/api/v1/admin/orders/${_id}/refunded-outside`)
      .send({ reference: 'utr-4123456789' });
    expect(again.body.error.code).toBe('REFUND_NOT_FAILED');
  });

  it('sends the money back when the shopper cancels a paid order', async () => {
    const { agent, number } = await paidOrder();
    const res = await agent.post(`${URL}/orders/${number}/cancel`).send({ reason: 'changed_mind' });
    expect(res.status).toBe(200);
    const saved = await until(async () => {
      const o = await orderOf(number);
      return o.payment.status === 'refunded' && o;
    });
    expect(saved.payment.refund.id).toMatch(/^rfnd_/);
    expect(razorpay.refunds).toHaveLength(1);
    expect(await stockOf()).toBe(5);
  });

  it('retries a failed refund in the sweep, and Razorpay confirms it later', async () => {
    const owner = await signedIn(await addMember());
    const { number } = await paidOrder();
    const { _id } = await orderOf(number);
    razorpay.refundFails = true;
    await owner.post(`/api/v1/admin/orders/${_id}/cancel`).send({ reason: 'out_of_stock' });
    // Wait for the failed try to finish (not just start), or the sweep below
    // would see it still in flight and leave it.
    await until(async () => (await orderOf(number)).payment.refund.status === 'failed');
    expect((await orderOf(number)).payment).toMatchObject({
      status: 'refund_due',
      refund: { attempts: 1 },
    });

    razorpay.refundFails = false;
    razorpay.refundStatus = 'pending';
    await sweepPayments();
    const pending = await orderOf(number);
    expect(pending.payment).toMatchObject({
      status: 'refund_due',
      refund: { attempts: 2, status: 'pending' },
    });

    const refund = razorpay.refunds.at(-1);
    await sendWebhook(
      razorpay.webhook('refund.processed', { refund: { ...refund, status: 'processed' } }),
    );
    expect((await orderOf(number)).payment.status).toBe('refunded');
    expect(razorpay.refunds).toHaveLength(1);
  });

  it('gives back a second payment for an order already paid', async () => {
    const { agent, addressId } = await shopper();
    const { number, checkout } = (await placeOnline(agent, addressId)).body.data;
    await verify(agent, number, razorpay.pay(checkout.gatewayOrderId));
    const twice = razorpay.pay(checkout.gatewayOrderId);
    await sendWebhook(razorpay.webhook('payment.captured', { payment: twice.payment }));
    expect(razorpay.refunds).toEqual([
      expect.objectContaining({ payment_id: twice.paymentId, receipt: `${number}-extra` }),
    ]);
    expect((await orderOf(number)).payment.status).toBe('paid');
  });
});
