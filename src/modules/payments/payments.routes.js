import { Router } from 'express';
import { AppError } from '../../utils/AppError.js';
import { handleWebhook } from './payment.service.js';
import { webhookSignatureOk } from './razorpay.js';

/** The exact path typed into Razorpay → Webhooks (under the API prefix). */
export const WEBHOOK_PATH = '/payments/razorpay/webhook';

/**
 * Razorpay's server telling us about payments and refunds. Mounted before the
 * rate limiter and the cookie checks: Razorpay is not a browser. Only a body
 * signed with our webhook secret is acted on.
 */
export const paymentsRouter = Router();

paymentsRouter.post('/razorpay/webhook', async (req, res) => {
  if (!webhookSignatureOk(req.rawBody, req.get('x-razorpay-signature'))) {
    throw AppError.badRequest('WEBHOOK_SIGNATURE_INVALID', 'Webhook signature does not match');
  }
  const outcome = await handleWebhook(req.body);
  req.log.info(
    { event: req.body?.event, eventId: req.get('x-razorpay-event-id'), outcome },
    'Razorpay webhook',
  );
  res.json({ success: true });
});
