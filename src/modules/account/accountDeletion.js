import mongoose from 'mongoose';
import { logger } from '../../config/logger.js';
import { sendEmail } from '../../services/email/index.js';
import { escape, layout } from '../../services/email/layout.js';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import { verifyPassword } from '../../utils/crypto.js';
import { withTransaction } from '../../utils/transaction.js';
import { StockAlert } from '../catalog/stockAlert.model.js';
import { Order } from '../orders/order.model.js';
import { Return } from '../returns/return.model.js';
import { Customer } from './customer.model.js';
import { CustomerSession } from './customerSession.model.js';

/**
 * "Delete my account" (DPDP Act 2023: the right to erasure).
 *
 * The account and what it holds are erased: name, email, phone, password,
 * Google link, addresses, wishlist, team notes, back-in-stock requests and
 * every signed-in device. Orders and their tax invoices stay, as GST law
 * requires (they keep the name and address they were shipped to), but they
 * no longer lead to an account. The email is free to sign up again.
 *
 * Refused while an order is on its way or a return or refund is open, so
 * nothing the shopper is owed gets lost.
 */
const T = (q) => mongoose.trusted(q);
const MOVING = ['pending_payment', 'placed', 'confirmed', 'packed', 'shipped', 'out_for_delivery'];
const OPEN_RETURNS = ['requested', 'pickup_scheduled', 'picked_up'];

function goodbyeEmail({ to, name }) {
  const first = name.split(' ')[0];
  return sendEmail({
    to,
    subject: 'Your Vastranchal Studio account is deleted',
    text: [
      `Hi ${first},`,
      '',
      'Your Vastranchal Studio account and its personal details have been deleted, as you asked. Records of past orders and their tax invoices are kept for as long as tax law requires, and are no longer linked to an account.',
      '',
      'You are welcome back any time.',
      '',
      '— हिंदी में —',
      `नमस्ते ${first}, आपके कहने पर आपका Vastranchal Studio अकाउंट और उसकी निजी जानकारी हटा दी गई है। पुराने ऑर्डर और टैक्स इनवॉइस टैक्स क़ानून के हिसाब से रखे जाते हैं, अब वे किसी अकाउंट से जुड़े नहीं हैं।`,
    ].join('\n'),
    html: layout({
      heading: `Your account is deleted`,
      paragraphs: [
        `Hi ${escape(first)}, your account and its personal details have been deleted, as you asked.`,
        'Records of past orders and their tax invoices are kept for as long as tax law requires, and are no longer linked to an account.',
      ],
      button: { href: env.clientUrl, label: 'Visit the shop' },
      after: ['You are welcome back any time.'],
      hindi: [
        `नमस्ते ${escape(first)}, आपका अकाउंट और उसकी निजी जानकारी हटा दी गई है। पुराने ऑर्डर और इनवॉइस टैक्स क़ानून के हिसाब से रखे जाते हैं।`,
      ],
      footer: 'Vastranchal Studio · the last email about this account.',
    }),
  });
}

/** POST /account/me/delete { password? , confirm? } */
export async function deleteAccount(req, { password, confirm }) {
  const customer = await Customer.findById(req.customer._id).select('+passwordHash');
  if (customer.passwordHash) {
    if (!password || !(await verifyPassword(password, customer.passwordHash))) {
      throw AppError.validation(
        [{ field: 'password', code: 'CURRENT_PASSWORD_WRONG', message: 'Wrong password' }],
        { code: 'CURRENT_PASSWORD_WRONG', field: 'password' },
      );
    }
  } else if (confirm !== 'DELETE') {
    // A Google-only account has no password: typing DELETE confirms it.
    throw AppError.unprocessable('DELETE_CONFIRM_REQUIRED', 'Type DELETE to confirm', {
      field: 'confirm',
    });
  }

  const [moving, returning] = await Promise.all([
    Order.exists({ customer: customer._id, status: T({ $in: MOVING }) }),
    Return.exists({
      customer: customer._id,
      $or: [
        { status: T({ $in: OPEN_RETURNS }) },
        { status: 'completed', 'refund.status': T({ $in: ['pending', 'failed'] }) },
      ],
    }),
  ]);
  if (moving || returning) {
    throw AppError.conflict(
      moving ? 'DELETE_ORDER_OPEN' : 'DELETE_RETURN_OPEN',
      'Finish open orders and returns first',
    );
  }

  const { email, name } = customer;
  await withTransaction(async (session) => {
    await Customer.updateOne(
      { _id: customer._id },
      {
        $set: {
          name: 'Deleted customer',
          email: `deleted-${customer._id}@deleted.invalid`,
          status: 'deleted',
          deletedAt: new Date(),
          addresses: [],
          wishlist: [],
          notes: [],
          codOff: null,
        },
        $unset: {
          phone: 1,
          passwordHash: 1,
          passwordSetAt: 1,
          googleId: 1,
          gender: 1,
          birthday: 1,
          emailVerifiedAt: 1,
          emailVerify: 1,
          passwordReset: 1,
          lastSignInAt: 1,
        },
      },
      { session },
    );
    await CustomerSession.deleteMany({ customer: customer._id }, { session });
    await StockAlert.deleteMany({ customer: customer._id }, { session });
  });

  Promise.resolve()
    .then(() => goodbyeEmail({ to: email, name }))
    .catch((err) => logger.error({ err }, 'Goodbye email failed'));
  return { deleted: true };
}
