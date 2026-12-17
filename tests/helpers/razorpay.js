import crypto from 'node:crypto';
import { vi } from 'vitest';

/**
 * A pretend Razorpay: answers the REST calls our server makes (fetch to
 * api.razorpay.com), and plays the shopper paying in Razorpay's window.
 * Nothing leaves the machine. Keys match vitest.config.js.
 */
const BASE = 'https://api.razorpay.com/v1';
const KEY_SECRET = 'fake-razorpay-secret';
const WEBHOOK_SECRET = 'fake-webhook-secret';

const hmac = (secret, text) => crypto.createHmac('sha256', secret).update(text).digest('hex');
const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function fakeRazorpay() {
  let seq = 0;
  const id = (prefix) => `${prefix}_Test${String((seq += 1)).padStart(8, '0')}`;
  const fake = {
    orders: new Map(),
    payments: new Map(),
    refunds: [],
    calls: [],
    down: false,
    refundFails: false,
    refundStatus: 'processed',
  };
  const realFetch = globalThis.fetch;

  vi.stubGlobal('fetch', async (url, init = {}) => {
    if (!String(url).startsWith(BASE)) return realFetch(url, init);
    if (fake.down) throw new TypeError('fetch failed');
    const path = String(url).slice(BASE.length);
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    fake.calls.push({ method, path, body, auth: init.headers?.authorization });
    let m;

    if (method === 'POST' && path === '/orders') {
      const order = { id: id('order'), entity: 'order', status: 'created', ...body };
      fake.orders.set(order.id, order);
      return json(200, order);
    }
    if (method === 'GET' && (m = path.match(/^\/orders\/([^/]+)\/payments$/))) {
      const items = [...fake.payments.values()].filter((p) => p.order_id === m[1]);
      return json(200, { entity: 'collection', count: items.length, items });
    }
    if (method === 'GET' && (m = path.match(/^\/payments\/([^/]+)$/))) {
      const payment = fake.payments.get(m[1]);
      return payment ? json(200, payment) : json(400, { error: { code: 'BAD_REQUEST_ERROR' } });
    }
    if (method === 'POST' && (m = path.match(/^\/payments\/([^/]+)\/capture$/))) {
      const payment = fake.payments.get(m[1]);
      payment.status = 'captured';
      return json(200, payment);
    }
    if (method === 'POST' && (m = path.match(/^\/payments\/([^/]+)\/refund$/))) {
      if (fake.refundFails) {
        return json(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'refund failed' } });
      }
      const refund = {
        id: id('rfnd'),
        entity: 'refund',
        payment_id: m[1],
        amount: body.amount,
        receipt: body.receipt,
        status: fake.refundStatus,
      };
      fake.refunds.push(refund);
      return json(200, refund);
    }
    return json(404, { error: { code: 'NOT_FOUND' } });
  });

  /**
   * The shopper pays in Razorpay's window. Returns what the window hands the
   * browser (sent to /payment/verify). amount defaults to the order's.
   */
  fake.pay = (gatewayOrderId, { amount, status = 'captured', method = 'upi' } = {}) => {
    const order = fake.orders.get(gatewayOrderId);
    const payment = {
      id: id('pay'),
      entity: 'payment',
      order_id: gatewayOrderId,
      amount: amount ?? order.amount,
      currency: 'INR',
      status,
      method,
    };
    fake.payments.set(payment.id, payment);
    return {
      paymentId: payment.id,
      gatewayOrderId,
      signature: hmac(KEY_SECRET, `${gatewayOrderId}|${payment.id}`),
      payment,
    };
  };

  /** A webhook body as Razorpay would send it, with its signature header. */
  fake.webhook = (event, entities) => {
    const raw = JSON.stringify({
      entity: 'event',
      event,
      payload: Object.fromEntries(
        Object.entries(entities).map(([key, entity]) => [key, { entity }]),
      ),
    });
    return { raw, signature: hmac(WEBHOOK_SECRET, raw) };
  };

  fake.restore = () => vi.unstubAllGlobals();
  return fake;
}
