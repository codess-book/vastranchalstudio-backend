import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Customer } from '../src/modules/account/customer.model.js';
import { Activity } from '../src/modules/activity/activity.model.js';
import { Category } from '../src/modules/catalog/category.model.js';
import { Product } from '../src/modules/catalog/product.model.js';
import { Notification } from '../src/modules/notifications/notification.model.js';
import { Order } from '../src/modules/orders/order.model.js';
import { sweepPayments } from '../src/modules/payments/payment.service.js';
import { Return } from '../src/modules/returns/return.model.js';
import { MediaUpload } from '../src/services/media/upload.model.js';
import { clearOutbox, outbox } from '../src/services/email/index.js';
import { addMember, app, photo, signedIn } from './helpers/admin.js';
import { fakeRazorpay } from './helpers/razorpay.js';

const URL = '/api/v1/account';
const ADMIN = '/api/v1/admin/returns';
const WEBHOOK = '/api/v1/payments/razorpay/webhook';
const DAY = 86_400_000;
const codeOf = (res) => res.body.error?.code;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let keySeq = 0;
const newKey = () => `test-return-key-${Date.now()}-${(keySeq += 1)}`;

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

const bag = () => [
  { slug: 'silk-saree', size: 'M', quantity: 2 },
  { slug: 'cotton-kurta', size: 'L', quantity: 1 },
];

async function place(agent, addressId, { paymentMethod = 'cod', items = bag(), couponCode } = {}) {
  const q = await agent.post(`${URL}/checkout/quote`).send({ items, couponCode });
  const res = await agent
    .post(`${URL}/orders`)
    .set('Idempotency-Key', newKey())
    .send({
      items,
      addressId,
      paymentMethod,
      couponCode,
      expectedTotal: q.body.data.totals.total + (paymentMethod === 'cod' ? q.body.data.cod.fee : 0),
    });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return res.body.data;
}

/** Delivered `daysAgo` days ago, as the team's "Delivered" step would leave it. */
async function deliver(number, daysAgo = 1) {
  const at = new Date(Date.now() - daysAgo * DAY);
  await Order.updateOne(
    { number },
    { $set: { status: 'delivered', deliveredAt: at, 'payment.status': 'paid' } },
  );
}

/** A COD order, delivered yesterday. */
async function delivered(agent, addressId, options) {
  const order = await place(agent, addressId, options);
  await deliver(order.number);
  return (await agent.get(`${URL}/orders/${order.number}`)).body.data;
}

/** An online order, paid and delivered yesterday. */
async function paidOnline(agent, addressId) {
  const placed = await place(agent, addressId, { paymentMethod: 'online' });
  const answer = razorpay.pay(placed.checkout.gatewayOrderId);
  const res = await agent.post(`${URL}/orders/${placed.number}/payment/verify`).send({
    paymentId: answer.paymentId,
    gatewayOrderId: answer.gatewayOrderId,
    signature: answer.signature,
  });
  if (res.status !== 200) throw new Error(JSON.stringify(res.body));
  await deliver(placed.number);
  return (await agent.get(`${URL}/orders/${placed.number}`)).body.data;
}

const lineOf = (order, slug) => order.items.find((i) => i.slug === slug);
const ask = (agent, order, body) => agent.post(`${URL}/orders/${order.number}/returns`).send(body);
const stockOf = async (slug, size) =>
  (await Product.findOne({ slug }).lean()).sizes.find((s) => s.size === size).stock;
const sendWebhook = ({ raw, signature }) =>
  request(app)
    .post(WEBHOOK)
    .set('content-type', 'application/json')
    .set('x-razorpay-signature', signature)
    .send(raw);

let razorpay;
beforeEach(async () => {
  razorpay = fakeRazorpay();
  clearOutbox();
  await Category.create({
    _id: 'sarees',
    label: 'Sarees',
    labelKey: 'sarees',
    group: 'Ethnic',
    sizeSet: 'apparel',
    position: 1,
  });
  await Product.create([
    {
      name: 'silk saree',
      slug: 'silk-saree',
      category: 'sarees',
      status: 'active',
      images: [photo('silk', 'products')],
      price: 3000,
      mrp: 3000,
      sizes: [{ size: 'M', stock: 9 }],
    },
    {
      name: 'cotton kurta',
      slug: 'cotton-kurta',
      category: 'sarees',
      status: 'active',
      images: [photo('kurta', 'products')],
      price: 1000,
      mrp: 1000,
      sizes: [{ size: 'L', stock: 5 }],
    },
  ]);
});
afterEach(() => razorpay.restore());

describe('asking for a return', () => {
  it('opens once delivered, for the return window, and says what can go back', async () => {
    const { agent, addressId } = await shopper();
    const order = await place(agent, addressId);
    const before = (await agent.get(`${URL}/orders/${order.number}`)).body.data;
    expect(before.returnWindow).toBeNull();
    expect(
      codeOf(
        await ask(agent, before, {
          items: [{ lineId: lineOf(before, 'silk-saree').id, quantity: 1, reason: 'size-small' }],
          upi: 'priya@okhdfc',
        }),
      ),
    ).toBe('RETURN_NOT_DELIVERED');

    await deliver(order.number, 2);
    const after = (await agent.get(`${URL}/orders/${order.number}`)).body.data;
    expect(after.returnWindow).toMatchObject({ open: true, daysLeft: 5 });
    expect(after.returnable).toEqual({
      [lineOf(after, 'silk-saree').id]: 2,
      [lineOf(after, 'cotton-kurta').id]: 1,
    });
    expect(after.returns).toEqual([]);

    await deliver(order.number, 8);
    const late = (await agent.get(`${URL}/orders/${order.number}`)).body.data;
    expect(late.returnWindow.open).toBe(false);
    const res = await ask(agent, late, {
      items: [{ lineId: lineOf(late, 'silk-saree').id, quantity: 1, reason: 'size-small' }],
      upi: 'priya@okhdfc',
    });
    expect(res.status).toBe(409);
    expect(codeOf(res)).toBe('RETURN_WINDOW_CLOSED');
  });

  it('makes one return per piece, with the refund the shopper really paid', async () => {
    await Settings_coupon();
    const { agent, addressId } = await shopper();
    // ₹7,000 of pieces, ₹700 coupon off: each piece gives back 90%.
    const order = await delivered(agent, addressId, { couponCode: 'TEN' });
    const silk = lineOf(order, 'silk-saree');
    const kurta = lineOf(order, 'cotton-kurta');
    clearOutbox();

    const res = await ask(agent, order, {
      items: [
        { lineId: silk.id, quantity: 1, reason: 'size-small' },
        { lineId: kurta.id, quantity: 1, reason: 'quality' },
      ],
      comment: 'The saree is too short for me',
      upi: 'priya.s@okhdfcbank',
    });
    expect(res.status).toBe(201);
    const data = res.body.data;
    expect(data.returns).toHaveLength(2);
    expect(data.returns[0]).toMatchObject({
      number: expect.stringMatching(/^R\d{10}$/),
      lineId: silk.id,
      quantity: 1,
      reason: 'size-small',
      status: 'requested',
      refundAmount: 2700,
      refundTo: 'upi',
      upi: 'priya.s@okhdfcbank',
      canWithdraw: true,
    });
    expect(data.returns[1].refundAmount).toBe(900);
    expect(data.returnable).toEqual({ [silk.id]: 1, [kurta.id]: 0 });

    // One email for the request; the team sees each piece under the bell.
    await sleep(50);
    expect(outbox).toHaveLength(1);
    expect(outbox[0].subject).toContain(order.number);
    expect(outbox[0].text).toContain('₹3,600');
    const bell = await Notification.find({ type: 'return_requested' }).lean();
    expect(bell).toHaveLength(2);
    expect(bell[0].permission).toBe('returns.manage');

    // The rest of the saree can still go back; more than that cannot.
    const again = await ask(agent, order, {
      items: [{ lineId: silk.id, quantity: 2, reason: 'size-small' }],
      upi: 'priya.s@okhdfcbank',
    });
    expect(codeOf(again)).toBe('RETURN_QUANTITY_TOO_HIGH');
    expect(again.body.error.params).toEqual({ max: 1 });
    expect(
      codeOf(
        await ask(agent, order, {
          items: [{ lineId: kurta.id, quantity: 1, reason: 'quality' }],
          upi: 'priya.s@okhdfcbank',
        }),
      ),
    ).toBe('RETURN_ALREADY_REQUESTED');
  });

  it('needs a UPI ID for COD, a photo for damage, and only our own uploads', async () => {
    const { agent, addressId } = await shopper();
    const order = await delivered(agent, addressId);
    const lineId = lineOf(order, 'silk-saree').id;

    expect(
      codeOf(await ask(agent, order, { items: [{ lineId, quantity: 1, reason: 'quality' }] })),
    ).toBe('UPI_REQUIRED');
    expect(
      codeOf(
        await ask(agent, order, {
          items: [{ lineId, quantity: 1, reason: 'quality' }],
          upi: 'not a upi',
        }),
      ),
    ).toBe('UPI_FORMAT');
    expect(
      codeOf(
        await ask(agent, order, {
          items: [{ lineId, quantity: 1, reason: 'damaged' }],
          upi: 'priya@okhdfc',
        }),
      ),
    ).toBe('RETURN_PHOTO_REQUIRED');
    // A product photo (or anything outside the returns folder) is refused.
    expect(
      codeOf(
        await ask(agent, order, {
          items: [{ lineId, quantity: 1, reason: 'damaged' }],
          upi: 'priya@okhdfc',
          photos: [photo('silk', 'products')],
        }),
      ),
    ).toBe('PHOTO_NOT_UPLOADED');
    const ok = await ask(agent, order, {
      items: [{ lineId, quantity: 1, reason: 'damaged' }],
      upi: 'priya@okhdfc',
      photos: [photo('tear', 'returns')],
    });
    expect(ok.status).toBe(201);
  });

  it('signs photo uploads for shoppers into the returns folder', async () => {
    const { agent } = await shopper();
    const res = await agent.post(`${URL}/returns/photos/sign`);
    expect(res.status).toBe(200);
    expect(res.body.data.fields.folder).toBe('vastranchal/test/returns');
    expect(await MediaUpload.countDocuments()).toBe(1);
    // Not for the team: no purpose there uploads into returns.
    const owner = await signedIn(await addMember());
    const admin = await owner
      .post('/api/v1/admin/media/sign')
      .send({ kind: 'image', purpose: 'returns' });
    expect(admin.status).toBe(403);
  });

  it('keeps another shopper out, and two requests at once make one return', async () => {
    const { agent, addressId } = await shopper();
    const order = await delivered(agent, addressId);
    const body = {
      items: [{ lineId: lineOf(order, 'cotton-kurta').id, quantity: 1, reason: 'quality' }],
      upi: 'priya@okhdfc',
    };
    const other = (await shopper('meera@mail.test')).agent;
    expect(codeOf(await ask(other, order, body))).toBe('ORDER_NOT_FOUND');

    const [a, b] = await Promise.all([ask(agent, order, body), ask(agent, order, body)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await Return.countDocuments()).toBe(1);
  });

  it('can be withdrawn until the pickup is booked, and asked for again', async () => {
    const { agent, addressId } = await shopper();
    const order = await delivered(agent, addressId);
    const lineId = lineOf(order, 'cotton-kurta').id;
    const body = { items: [{ lineId, quantity: 1, reason: 'quality' }], upi: 'priya@okhdfc' };
    const made = (await ask(agent, order, body)).body.data.returns[0];

    const back = await agent.post(`${URL}/returns/${made.number}/withdraw`);
    expect(back.status).toBe(200);
    expect(back.body.data.returns[0]).toMatchObject({ status: 'cancelled', canWithdraw: false });
    expect(back.body.data.returnable[lineId]).toBe(1);

    const again = (await ask(agent, order, body)).body.data.returns[1];
    const owner = await signedIn(await addMember());
    await owner.post(`${ADMIN}/${again.number}/approve`);
    expect(codeOf(await agent.post(`${URL}/returns/${again.number}/withdraw`))).toBe(
      'RETURN_CANT_WITHDRAW',
    );
  });
});

describe('the team handling a return', () => {
  it('COD: approve → picked up → refund by UPI with its reference, piece back on sale', async () => {
    const { agent, addressId } = await shopper();
    const order = await delivered(agent, addressId);
    const made = (
      await ask(agent, order, {
        items: [{ lineId: lineOf(order, 'silk-saree').id, quantity: 2, reason: 'size-large' }],
        upi: 'priya@okhdfc',
      })
    ).body.data.returns[0];
    const owner = await signedIn(await addMember());

    const list = (await owner.get(`${ADMIN}?status=requested`)).body.data;
    expect(list.counts).toMatchObject({ requested: 1, all: 1 });
    expect(list.items[0]).toMatchObject({
      id: made.number,
      orderNumber: order.number,
      customer: 'Priya Sharma',
      item: { name: 'silk saree', size: 'M', quantity: 2, reason: 'size-large' },
      refundAmount: 6000,
      paymentMethod: 'cod',
    });
    const dash = (await owner.get('/api/v1/admin/dashboard')).body.data;
    expect(dash.attention.returns).toBe(1);

    // Steps can't be skipped.
    expect(codeOf(await owner.post(`${ADMIN}/${made.number}/picked-up`))).toBe(
      'RETURN_ALREADY_UPDATED',
    );
    clearOutbox();
    const approved = await owner.post(`${ADMIN}/${made.number}/approve`);
    expect(approved.body.data.status).toBe('pickup_scheduled');
    await sleep(50);
    expect(outbox[0].subject).toContain('approved');
    expect(codeOf(await owner.post(`${ADMIN}/${made.number}/approve`))).toBe(
      'RETURN_ALREADY_UPDATED',
    );
    await owner.post(`${ADMIN}/${made.number}/picked-up`);

    const stock = await stockOf('silk-saree', 'M');
    expect(
      codeOf(await owner.post(`${ADMIN}/${made.number}/complete`).send({ restock: true })),
    ).toBe('UTR_REQUIRED');
    clearOutbox();
    const done = await owner
      .post(`${ADMIN}/${made.number}/complete`)
      .send({ restock: true, reference: '412345678901' });
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({
      status: 'completed',
      refundTo: 'priya@okhdfc',
      refund: { status: 'processed', reference: '412345678901' },
      restocked: true,
    });
    expect(await stockOf('silk-saree', 'M')).toBe(stock + 2);
    expect(razorpay.refunds).toHaveLength(0);
    await sleep(50);
    expect(outbox[0].text).toContain('412345678901');

    const mine = (await agent.get(`${URL}/orders/${order.number}`)).body.data.returns[0];
    expect(mine).toMatchObject({ status: 'completed', refund: { status: 'processed' } });
    expect(await Activity.countDocuments({ 'target.kind': 'return' })).toBe(3);
  });

  it('online: refunds through Razorpay, finished by the webhook', async () => {
    const { agent, addressId } = await shopper();
    const order = await paidOnline(agent, addressId);
    const made = (
      await ask(agent, order, {
        items: [{ lineId: lineOf(order, 'cotton-kurta').id, quantity: 1, reason: 'quality' }],
      })
    ).body.data.returns[0];
    expect(made).toMatchObject({ refundTo: 'original', upi: null, refundAmount: 1000 });

    const owner = await signedIn(await addMember());
    await owner.post(`${ADMIN}/${made.number}/approve`);
    await owner.post(`${ADMIN}/${made.number}/picked-up`);
    razorpay.refundStatus = 'pending';
    const done = await owner.post(`${ADMIN}/${made.number}/complete`).send({ restock: false });
    expect(done.body.data.refund).toMatchObject({ status: 'pending' });
    expect(razorpay.refunds).toHaveLength(1);
    expect(razorpay.refunds[0]).toMatchObject({ amount: 100000, receipt: made.number });
    expect(await stockOf('cotton-kurta', 'L')).toBe(4); // not restocked

    const hook = razorpay.webhook('refund.processed', { refund: { id: razorpay.refunds[0].id } });
    expect((await sendWebhook(hook)).status).toBe(200);
    const saved = await Return.findOne({ number: made.number }).lean();
    expect(saved.refund).toMatchObject({ status: 'processed', doneAt: expect.any(Date) });
    // The order itself stays paid: only one piece came back.
    expect((await Order.findOne({ number: order.number }).lean()).payment.status).toBe('paid');
  });

  it('online: a failed refund is retried by the sweep, then the team is told', async () => {
    const { agent, addressId } = await shopper();
    const order = await paidOnline(agent, addressId);
    const made = (
      await ask(agent, order, {
        items: [{ lineId: lineOf(order, 'cotton-kurta').id, quantity: 1, reason: 'quality' }],
      })
    ).body.data.returns[0];
    const owner = await signedIn(await addMember());
    await owner.post(`${ADMIN}/${made.number}/approve`);
    await owner.post(`${ADMIN}/${made.number}/picked-up`);
    razorpay.refundFails = true;
    const done = await owner.post(`${ADMIN}/${made.number}/complete`).send({});
    expect(done.status).toBe(200);
    expect(done.body.data.refund).toMatchObject({ status: 'failed', attempts: 1 });

    await sweepPayments();
    await sweepPayments();
    const saved = await Return.findOne({ number: made.number }).lean();
    expect(saved.refund.attempts).toBe(3);
    await sleep(50);
    expect(await Notification.countDocuments({ type: 'return_refund_failed' })).toBe(1);

    // Razorpay back: nothing more is tried automatically; the team acts.
    razorpay.refundFails = false;
    await sweepPayments();
    expect(razorpay.refunds).toHaveLength(0);

    // The team sends it by UPI and records the number: never sent again.
    expect(
      codeOf(await owner.post(`${ADMIN}/${made.number}/refunded-outside`).send({ reference: 'x' })),
    ).toBe('UTR_FORMAT');
    const outside = await owner
      .post(`${ADMIN}/${made.number}/refunded-outside`)
      .send({ reference: '412345678901' });
    expect(outside.status).toBe(200);
    expect(outside.body.data.refund).toMatchObject({
      status: 'processed',
      reference: '412345678901',
      outside: true,
    });
    expect(
      codeOf(
        await owner
          .post(`${ADMIN}/${made.number}/refunded-outside`)
          .send({ reference: '412345678901' }),
      ),
    ).toBe('REFUND_NOT_FAILED');
    await sweepPayments();
    expect(razorpay.refunds).toHaveLength(0);
  });

  it('cannot mark a refund Razorpay is still handling as sent another way', async () => {
    const { agent, addressId } = await shopper();
    const order = await paidOnline(agent, addressId);
    const made = (
      await ask(agent, order, {
        items: [{ lineId: lineOf(order, 'cotton-kurta').id, quantity: 1, reason: 'quality' }],
      })
    ).body.data.returns[0];
    const owner = await signedIn(await addMember());
    await owner.post(`${ADMIN}/${made.number}/approve`);
    await owner.post(`${ADMIN}/${made.number}/picked-up`);
    razorpay.refundStatus = 'pending';
    await owner.post(`${ADMIN}/${made.number}/complete`).send({});
    const res = await owner
      .post(`${ADMIN}/${made.number}/refunded-outside`)
      .send({ reference: '412345678901' });
    expect(codeOf(res)).toBe('REFUND_NOT_FAILED');
  });

  it('can reject at review or after the check, with the reason told to the shopper', async () => {
    const { agent, addressId } = await shopper();
    const order = await delivered(agent, addressId);
    const made = (
      await ask(agent, order, {
        items: [
          { lineId: lineOf(order, 'silk-saree').id, quantity: 1, reason: 'size-small' },
          { lineId: lineOf(order, 'cotton-kurta').id, quantity: 1, reason: 'quality' },
        ],
        upi: 'priya@okhdfc',
      })
    ).body.data.returns;
    const owner = await signedIn(await addMember());

    expect(codeOf(await owner.post(`${ADMIN}/${made[0].number}/reject`).send({}))).toBe(
      'REASON_REQUIRED',
    );
    clearOutbox();
    const first = await owner
      .post(`${ADMIN}/${made[0].number}/reject`)
      .send({ reason: 'late', message: 'Sorry about this.' });
    expect(first.body.data).toMatchObject({ status: 'rejected', rejectReason: 'late' });
    await sleep(50);
    expect(outbox[0].text).toContain('after the return window');
    expect(outbox[0].text).not.toContain('send the piece back');

    await owner.post(`${ADMIN}/${made[1].number}/approve`);
    // Not while the courier is on the way.
    expect(
      codeOf(await owner.post(`${ADMIN}/${made[1].number}/reject`).send({ reason: 'worn' })),
    ).toBe('RETURN_ALREADY_UPDATED');
    await owner.post(`${ADMIN}/${made[1].number}/picked-up`);
    clearOutbox();
    await owner.post(`${ADMIN}/${made[1].number}/reject`).send({ reason: 'worn' });
    await sleep(50);
    expect(outbox[0].text).toContain('send the piece back');

    const mine = (await agent.get(`${URL}/orders/${order.number}`)).body.data;
    expect(mine.returns.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(mine.returns[0].rejection).toEqual({ reason: 'late', message: 'Sorry about this.' });
    // A turned-down piece can't simply be asked for again.
    expect(mine.returnable[lineOf(order, 'silk-saree').id]).toBe(1);
    expect(mine.returnable[lineOf(order, 'cotton-kurta').id]).toBe(0);
  });

  it('is for people who handle returns; staff may, a missing return is 404', async () => {
    const { agent, addressId } = await shopper();
    const order = await delivered(agent, addressId);
    const made = (
      await ask(agent, order, {
        items: [{ lineId: lineOf(order, 'cotton-kurta').id, quantity: 1, reason: 'quality' }],
        upi: 'priya@okhdfc',
      })
    ).body.data.returns[0];
    const staff = await signedIn(await addMember({ email: 'staff@shop.test', role: 'staff' }));
    expect((await staff.get(`${ADMIN}/${made.number}`)).status).toBe(200);
    expect((await staff.get(`${ADMIN}/R0000000000`)).status).toBe(404);
    expect((await request(app).get(ADMIN).set('Origin', 'http://localhost:5174')).status).toBe(401);

    // The order page shows its returns; the order list shows the badge.
    const owner = await signedIn(await addMember());
    const id = String((await Order.findOne({ number: order.number }))._id);
    const detail = (await owner.get(`/api/v1/admin/orders/${id}`)).body.data;
    expect(detail.returns).toHaveLength(1);
    expect(detail.returnRequest).toMatchObject({ id: made.number, status: 'requested' });
    expect(detail.customerStats.returns).toBe(1);
    const list = (await owner.get('/api/v1/admin/orders?status=delivered')).body.data;
    expect(list.items[0].returnStatus).toBe('requested');
  });
});

/** A 10% coupon, for the refund-share test. */
async function Settings_coupon() {
  const { Coupon } = await import('../src/modules/coupons/coupon.model.js');
  await Coupon.create({
    code: 'TEN',
    type: 'percent',
    value: 10,
    active: true,
  });
}
