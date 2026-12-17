import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';

/**
 * The Razorpay REST API (https://razorpay.com/docs/api/), called with fetch
 * and the key pair as Basic auth. The secret never leaves the server; the
 * shop only ever gets the key id and Razorpay's order id.
 *
 * Amounts: we keep whole rupees, Razorpay takes paise.
 */
const BASE = 'https://api.razorpay.com/v1';
const TIMEOUT_MS = 15_000;

export const isReady = () => env.razorpay.isConfigured;
export const keyId = () => env.razorpay.keyId;
export const toPaise = (rupees) => Math.round(rupees * 100);

const gatewayDown = (cause) => {
  const err = new AppError(
    502,
    'PAYMENT_GATEWAY_DOWN',
    'The payment service did not answer. Please try again.',
  );
  err.cause = cause;
  return err;
};

async function call(method, path, body) {
  if (!isReady()) {
    throw AppError.unprocessable('PAYMENT_ONLINE_UNAVAILABLE', 'Online payment is not set up');
  }
  const auth = Buffer.from(`${env.razorpay.keyId}:${env.razorpay.keySecret}`).toString('base64');
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { authorization: `Basic ${auth}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw gatewayDown(err);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Razorpay's own words go to the log only (they can name our account).
    const err = gatewayDown(new Error(`Razorpay ${res.status}: ${data?.error?.description}`));
    err.gatewayStatus = res.status;
    err.gatewayCode = data?.error?.code;
    throw err;
  }
  return data;
}

/** A Razorpay order for one of ours: the checkout pays exactly this amount. */
export const createOrder = ({ amount, receipt, notes }) =>
  call('POST', '/orders', { amount: toPaise(amount), currency: 'INR', receipt, notes });

export const fetchPayment = (paymentId) =>
  call('GET', `/payments/${encodeURIComponent(paymentId)}`);

/** Every attempt to pay one Razorpay order (failed ones too). */
export const fetchOrderPayments = (gatewayOrderId) =>
  call('GET', `/orders/${encodeURIComponent(gatewayOrderId)}/payments`).then((r) => r.items ?? []);

/** Takes an authorized payment (when the account doesn't capture by itself). */
export const capturePayment = (paymentId, amount) =>
  call('POST', `/payments/${encodeURIComponent(paymentId)}/capture`, {
    amount: toPaise(amount),
    currency: 'INR',
  });

/** Gives the money back; `receipt` makes a retry of the same refund harmless. */
export const refundPayment = (paymentId, { amount, receipt, notes }) =>
  call('POST', `/payments/${encodeURIComponent(paymentId)}/refund`, {
    amount: toPaise(amount),
    speed: 'normal',
    receipt,
    notes,
  });

const sameHex = (a, b) => {
  const x = Buffer.from(String(a ?? ''), 'utf8');
  const y = Buffer.from(String(b ?? ''), 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const hmac = (secret, text) => crypto.createHmac('sha256', secret).update(text).digest('hex');

/** The checkout's answer is genuine: signed with our secret over "order_id|payment_id". */
export function checkoutSignatureOk({ gatewayOrderId, paymentId, signature }) {
  if (!isReady()) return false;
  return sameHex(hmac(env.razorpay.keySecret, `${gatewayOrderId}|${paymentId}`), signature);
}

/** A webhook came from Razorpay: signed with the webhook secret over the raw body. */
export function webhookSignatureOk(rawBody, signature) {
  if (!env.razorpay.webhookSecret || !rawBody) return false;
  return sameHex(hmac(env.razorpay.webhookSecret, rawBody), signature);
}
