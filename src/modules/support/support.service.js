import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { PERMISSIONS } from '../../config/permissions.js';
import { sendEmail } from '../../services/email/index.js';
import { escape, layout } from '../../services/email/layout.js';
import { AppError } from '../../utils/AppError.js';
import { paginate } from '../../utils/pagination.js';
import { recordActivity } from '../activity/activity.service.js';
import { Notification } from '../notifications/notification.model.js';
import { getSettings } from '../settings/settings.service.js';
import { ContactMessage, MESSAGE_STATUSES } from './message.model.js';

/**
 * The Contact page: a shopper's message is saved for the admin's inbox,
 * emailed to the store (Reply goes to the shopper), rings the admin bell,
 * and the shopper gets a copy with their reference number.
 */
const T = (q) => mongoose.trusted(q);
const notFound = () => AppError.notFound('MESSAGE_NOT_FOUND', 'Message not found');

const TOPIC_WORDS = {
  order: 'Order status',
  returns: 'Returns',
  payment: 'Payment or refund',
  size: 'Size help',
  product: 'Product question',
  other: 'Something else',
};

/** "T" + the date in India (yymmdd) + 4 random digits: T2612184831. */
const newNumber = (now = Date.now()) =>
  `T${new Date(now + 5.5 * 3600 * 1000).toISOString().slice(2, 10).replaceAll('-', '')}${crypto.randomInt(1000, 10000)}`;

function teamEmail(msg, to) {
  const lines = [
    `New message ${msg.number} from the Contact page.`,
    '',
    `Name: ${msg.name}`,
    `Mobile: +91 ${msg.phone}`,
    msg.email ? `Email: ${msg.email}` : 'Email: not given',
    msg.orderNumber ? `Order: ${msg.orderNumber}` : '',
    `Topic: ${TOPIC_WORDS[msg.topic]}`,
    '',
    msg.message,
    '',
    msg.email
      ? 'Reply to this email to answer them.'
      : 'No email given: reply on WhatsApp or call.',
    `WhatsApp: https://wa.me/91${msg.phone}`,
    `Open in the admin: ${env.adminUrl}/messages/${msg.number}`,
  ].filter((line, i, all) => line !== '' || all[i - 1] !== '');
  const html = layout({
    heading: `New message ${escape(msg.number)}`,
    paragraphs: [
      `<strong>${escape(msg.name)}</strong> · +91 ${escape(msg.phone)}${msg.email ? ` · ${escape(msg.email)}` : ''}`,
      `${escape(TOPIC_WORDS[msg.topic])}${msg.orderNumber ? ` · order ${escape(msg.orderNumber)}` : ''}`,
      escape(msg.message).replaceAll('\n', '<br>'),
    ],
    button: { href: `https://wa.me/91${msg.phone}`, label: 'Reply on WhatsApp' },
    after: [
      msg.email ? 'Or just reply to this email.' : 'They gave no email: WhatsApp or call them.',
    ],
    hindi: [
      `Contact पेज से नया संदेश (${escape(msg.number)})। जवाब देने के लिए WhatsApp बटन दबाएँ${msg.email ? ' या इस ईमेल का जवाब दें' : ''}।`,
    ],
    footer: 'Vastranchal Studio admin · from the Contact page',
  });
  return sendEmail({
    to,
    subject: `Contact: ${TOPIC_WORDS[msg.topic]} · ${msg.name} · ${msg.number}`,
    text: lines.join('\n'),
    html,
    ...(msg.email && { replyTo: msg.email }),
  });
}

function shopperEmail(msg) {
  const first = msg.name.split(' ')[0];
  const text = [
    `Hi ${first},`,
    '',
    `Thank you for writing to Vastranchal Studio. We have your message (reference ${msg.number}) and will reply within one working day, by email or WhatsApp.`,
    '',
    'Your message:',
    msg.message,
    '',
    '— हिंदी में —',
    `नमस्ते ${first}, आपका संदेश (रेफ़रेंस ${msg.number}) हमें मिल गया है। हम एक कामकाजी दिन में ईमेल या WhatsApp पर जवाब देंगे।`,
  ].join('\n');
  const html = layout({
    heading: `We have your message, ${escape(first)}`,
    paragraphs: [
      `Your reference is <strong>${escape(msg.number)}</strong>. We will reply within one working day, by email or WhatsApp.`,
      `<span style="color:#8a7d75">${escape(msg.message).replaceAll('\n', '<br>')}</span>`,
    ],
    button: { href: env.clientUrl, label: 'Visit the shop' },
    after: ['Need it sooner? Message us on WhatsApp from the Contact page.'],
    hindi: [
      `नमस्ते ${escape(first)}, आपका संदेश (रेफ़रेंस ${escape(msg.number)}) हमें मिल गया है। हम एक कामकाजी दिन में जवाब देंगे।`,
    ],
    footer: 'Vastranchal Studio · you get this because you wrote to us.',
  });
  return sendEmail({
    to: msg.email,
    subject: `We have your message (${msg.number}) — Vastranchal Studio`,
    text,
    html,
  });
}

/** POST /store/messages. `website` is a hidden field only bots fill in. */
export async function sendMessage(req, body) {
  if (body.website) {
    // Looks sent to the bot; nothing is saved or emailed.
    return { ticket: newNumber() };
  }
  let msg;
  for (let attempt = 1; !msg; attempt += 1) {
    try {
      msg = await ContactMessage.create({
        number: newNumber(),
        name: body.name,
        phone: body.phone,
        email: body.email,
        orderNumber: body.orderNumber,
        topic: body.topic,
        message: body.message,
        customer: req.customer?._id ?? null,
      });
    } catch (err) {
      if (err?.code === 11000 && attempt < 3) continue;
      throw err;
    }
  }

  Notification.create({
    type: 'contact_message',
    permission: PERMISSIONS.CUSTOMERS,
    message: { id: msg._id, number: msg.number, topic: msg.topic },
    data: { customer: msg.name },
  }).catch((err) =>
    logger.error({ err, msg: msg.number }, 'Could not ring the bell for a message'),
  );

  Promise.resolve()
    .then(async () => {
      const to = (await getSettings()).store.email;
      if (to) await teamEmail(msg, to);
      else
        logger.warn(
          { msg: msg.number },
          'Contact message: no store email in Settings to send it to',
        );
      if (msg.email) await shopperEmail(msg);
    })
    .catch((err) => logger.error({ err, msg: msg.number }, 'Contact message email failed'));

  return { ticket: msg.number };
}

/* ---------------- The team's inbox ---------------- */

const view = (m) => ({
  id: m.number,
  name: m.name,
  phone: m.phone,
  email: m.email,
  orderNumber: m.orderNumber,
  topic: m.topic,
  message: m.message,
  customerId: m.customer ? String(m.customer) : null,
  status: m.status,
  handledBy: m.handledBy?.at ? { name: m.handledBy.name, at: m.handledBy.at } : null,
  createdAt: m.createdAt,
});

/** GET /admin/messages?status=&page= → { items, counts, pagination } */
export async function listMessages({ status = 'new', page = 1 }) {
  const filter = status ? { status } : {};
  const [result, grouped] = await Promise.all([
    paginate(ContactMessage, filter, { page, pageSize: 25, sort: { createdAt: -1 } }),
    ContactMessage.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  const by = new Map(grouped.map((g) => [g._id, g.n]));
  const counts = Object.fromEntries(MESSAGE_STATUSES.map((s) => [s, by.get(s) ?? 0]));
  counts.all = grouped.reduce((n, g) => n + g.n, 0);
  return { items: result.items.map(view), counts, pagination: result.pagination };
}

export async function getMessage(number) {
  const m = await ContactMessage.findOne({ number }).lean();
  if (!m) throw notFound();
  return view(m);
}

/** PUT /admin/messages/:number/status { status }: replied, closed, or back to new. */
export async function setStatus(req, number, { status }) {
  const m = await ContactMessage.findOneAndUpdate(
    { number },
    {
      $set: {
        status,
        handledBy:
          status === 'new'
            ? { id: null, name: '', at: null }
            : { id: req.admin.id, name: req.admin.name, at: new Date() },
      },
    },
    { new: true },
  ).lean();
  if (!m) throw notFound();
  await recordActivity(req, {
    action: 'message.status',
    target: { kind: 'message', id: m._id },
    data: { number, status },
  });
  return view(m);
}

/** How many messages wait for an answer (the dashboard). */
export const countNewMessages = () => ContactMessage.countDocuments({ status: T({ $eq: 'new' }) });
