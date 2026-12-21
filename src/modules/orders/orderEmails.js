import { env } from '../../config/env.js';
import { PARCEL_BACK_REASONS } from '../../config/orders.js';
import { sendEmail } from '../../services/email/index.js';
import { escape, layout } from '../../services/email/layout.js';

/**
 * Order emails to shoppers, in English with a Hindi part. They never carry
 * anything that would let someone else act on the order: the button opens
 * the order in the shopper's own (signed-in) account.
 */
const FOOTER = 'Vastranchal Studio · you get this because you ordered from us.';
const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
const firstName = (name) => name.split(' ')[0];
const orderLink = (order) => `${env.clientUrl}/account/orders/${order.number}`;

const PAYMENT_WORDS = {
  cod: { en: 'Cash on Delivery', hi: 'कैश ऑन डिलीवरी' },
  online: { en: 'Paid online', hi: 'ऑनलाइन भुगतान' },
};

function itemsText(order) {
  return order.items.map(
    (i) =>
      `• ${i.name} (${i.size}${i.color ? `, ${i.color}` : ''}) × ${i.quantity}: ${rupees(i.price * i.quantity)}`,
  );
}

function itemsHtml(order) {
  const rows = order.items
    .map(
      (i) => `<tr>
<td style="padding:6px 0;font-size:14px;color:#3b2f2a">${escape(i.name)}<br><span style="font-size:12px;color:#8a7d75">${escape(i.size)}${i.color ? ` · ${escape(i.color)}` : ''} · Qty ${i.quantity}</span></td>
<td style="padding:6px 0;font-size:14px;color:#3b2f2a;text-align:right;white-space:nowrap">${rupees(i.price * i.quantity)}</td>
</tr>`,
    )
    .join('');
  const t = order.totals;
  const sum = (label, value) =>
    `<tr><td style="padding:3px 0;font-size:13px;color:#8a7d75">${label}</td><td style="padding:3px 0;font-size:13px;color:#8a7d75;text-align:right">${value}</td></tr>`;
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid #eadfd3;border-bottom:1px solid #eadfd3;margin:4px 0">
${rows}
${t.couponDiscount ? sum(`Coupon ${escape(order.coupon.code)}`, `−${rupees(t.couponDiscount)}`) : ''}
${sum('Delivery', t.shipping ? rupees(t.shipping) : 'Free')}
${t.codFee ? sum('Cash on Delivery charge', rupees(t.codFee)) : ''}
<tr><td style="padding:8px 0;font-size:15px;color:#211915;font-weight:bold">Total</td><td style="padding:8px 0;font-size:15px;color:#211915;font-weight:bold;text-align:right">${rupees(t.total)}</td></tr>
</table>`;
}

const addressLine = (a) =>
  [a.name, a.line1, a.line2, a.landmark, `${a.city}, ${a.state} ${a.pincode}`]
    .filter(Boolean)
    .join(', ');

/** "Thank you, we've got your order" (COD at once; online once paid). */
export function sendOrderPlacedEmail(order) {
  const first = firstName(order.contact.name);
  const pay = PAYMENT_WORDS[order.payment.method];
  const link = orderLink(order);
  const cod = order.payment.method === 'cod';

  const text = [
    `Hi ${first},`,
    '',
    `Thank you for shopping with Vastranchal Studio! We've got your order ${order.number}.`,
    '',
    ...itemsText(order),
    order.totals.couponDiscount
      ? `Coupon ${order.coupon.code}: −${rupees(order.totals.couponDiscount)}`
      : '',
    `Delivery: ${order.totals.shipping ? rupees(order.totals.shipping) : 'Free'}`,
    order.totals.codFee ? `Cash on Delivery charge: ${rupees(order.totals.codFee)}` : '',
    `Total: ${rupees(order.totals.total)} (${pay.en})`,
    '',
    `Delivering to: ${addressLine(order.address)}`,
    '',
    cod
      ? `Please keep ${rupees(order.totals.total)} ready when it arrives. We may call to confirm big orders.`
      : 'Your payment is received.',
    `We'll email you when it ships. See your order: ${link}`,
    '',
    '— हिंदी में —',
    `नमस्ते ${first}, Vastranchal Studio से खरीदारी के लिए धन्यवाद! आपका ऑर्डर ${order.number} हमें मिल गया है।`,
    `कुल: ${rupees(order.totals.total)} (${pay.hi})`,
    cod ? `डिलीवरी के समय ${rupees(order.totals.total)} तैयार रखें।` : 'आपका भुगतान मिल गया है।',
    'ऑर्डर भेजते ही हम आपको ईमेल करेंगे।',
  ]
    .filter((line) => line !== '')
    .join('\n');

  const html = layout({
    heading: `Thank you, ${escape(first)}!`,
    paragraphs: [
      `We’ve got your order <strong>${escape(order.number)}</strong>.`,
      itemsHtml(order),
      `<span style="font-size:13px;color:#8a7d75">${escape(pay.en)} · Delivering to ${escape(addressLine(order.address))}</span>`,
    ],
    button: { href: link, label: 'View my order' },
    after: [
      cod
        ? `Please keep ${rupees(order.totals.total)} ready when it arrives. We may call to confirm big orders.`
        : 'Your payment is received.',
      'We’ll email you as soon as it ships.',
    ],
    hindi: [
      `नमस्ते ${escape(first)}, खरीदारी के लिए धन्यवाद! आपका ऑर्डर <strong>${escape(order.number)}</strong> हमें मिल गया है।`,
      `कुल: ${rupees(order.totals.total)} (${pay.hi})।${cod ? ` डिलीवरी के समय ${rupees(order.totals.total)} तैयार रखें।` : ''}`,
      'ऑर्डर भेजते ही हम आपको ईमेल करेंगे।',
    ],
    footer: FOOTER,
  });

  return sendEmail({
    to: order.contact.email,
    subject: `Order ${order.number} received — Vastranchal Studio`,
    text,
    html,
  });
}

/** "Your order is cancelled" (by the shopper or the team). */
export function sendOrderCancelledEmail(order) {
  const first = firstName(order.contact.name);
  const link = orderLink(order);
  const refund = order.payment.status === 'refund_due';
  // It shipped but never reached them: say so, or "cancelled" is a surprise.
  const back = PARCEL_BACK_REASONS.includes(order.cancellation?.reason);
  const what = back
    ? `Your order ${order.number} could not be delivered, so we have closed it.`
    : `Your order ${order.number} has been cancelled.`;
  const whatHi = back
    ? `आपका ऑर्डर ${order.number} डिलीवर नहीं हो पाया, इसलिए हमने इसे बंद कर दिया है।`
    : `आपका ऑर्डर ${order.number} रद्द कर दिया गया है।`;
  const after = back
    ? 'Still want it? Message us on WhatsApp or place the order again.'
    : 'Questions? Just reply to this email or message us on WhatsApp.';
  const money = refund
    ? `Your refund of ${rupees(order.totals.total)} will be sent to your original payment method.`
    : 'You have not been charged.';
  const moneyHi = refund
    ? `${rupees(order.totals.total)} का रिफ़ंड आपके भुगतान के तरीके पर भेजा जाएगा।`
    : 'आपसे कोई पैसा नहीं लिया गया है।';

  const text = [
    `Hi ${first},`,
    '',
    `${what} ${money}`,
    after,
    `See your order: ${link}`,
    '',
    '— हिंदी में —',
    `नमस्ते ${first}, ${whatHi} ${moneyHi}`,
  ].join('\n');

  const html = layout({
    heading: `Order ${escape(order.number)} ${back ? 'not delivered' : 'cancelled'}`,
    paragraphs: [`Hi ${escape(first)},`, escape(what), money],
    button: { href: link, label: 'View my order' },
    after: [after],
    hindi: [`नमस्ते ${escape(first)}, ${escape(whatHi)}`, moneyHi],
    footer: FOOTER,
  });

  return sendEmail({
    to: order.contact.email,
    subject: `Order ${order.number} ${back ? 'could not be delivered' : 'cancelled'} — Vastranchal Studio`,
    text,
    html,
  });
}

/** One short "your order moved" email: shipped, out for delivery, delivered. */
function statusEmail(order, { subject, heading, lines, hindi }) {
  const first = firstName(order.contact.name);
  const link = orderLink(order);
  const text = [
    `Hi ${first},`,
    '',
    ...lines,
    `See your order: ${link}`,
    '',
    '— हिंदी में —',
    ...hindi.map((line) => line.replace(/<[^>]+>/g, '')),
  ].join('\n');
  const html = layout({
    heading,
    paragraphs: [`Hi ${escape(first)},`, ...lines.map(escape)],
    button: { href: link, label: 'Track my order' },
    after: ['Questions? Just reply to this email or message us on WhatsApp.'],
    hindi: hindi.map(escape),
    footer: FOOTER,
  });
  return sendEmail({ to: order.contact.email, subject, text, html });
}

/** "Your order is on its way", with the courier and tracking number. */
export function sendOrderShippedEmail(order) {
  const { name, trackingId } = order.courier;
  const cod = order.payment.method === 'cod' && order.payment.status === 'pending';
  return statusEmail(order, {
    subject: `Order ${order.number} is on its way — Vastranchal Studio`,
    heading: 'Your order is on its way',
    lines: [
      `Your order ${order.number} has been handed to ${name}. Tracking number: ${trackingId}.`,
      cod ? `Please keep ${rupees(order.totals.total)} ready for the delivery person.` : '',
    ].filter(Boolean),
    hindi: [
      `आपका ऑर्डर ${order.number} ${name} को सौंप दिया गया है। ट्रैकिंग नंबर: ${trackingId}।`,
      cod ? `डिलीवरी के समय ${rupees(order.totals.total)} तैयार रखें।` : '',
    ].filter(Boolean),
  });
}

export function sendOrderOutForDeliveryEmail(order) {
  const cod = order.payment.method === 'cod' && order.payment.status === 'pending';
  return statusEmail(order, {
    subject: `Order ${order.number} arrives today — Vastranchal Studio`,
    heading: 'Arriving today',
    lines: [
      `Your order ${order.number} is out for delivery. Please keep your phone close.`,
      cod ? `Amount to pay: ${rupees(order.totals.total)} (cash or UPI).` : '',
    ].filter(Boolean),
    hindi: [
      `आपका ऑर्डर ${order.number} आज पहुँचेगा। कृपया फ़ोन पास रखें।`,
      cod ? `देने की रकम: ${rupees(order.totals.total)} (कैश या UPI)।` : '',
    ].filter(Boolean),
  });
}

export function sendOrderDeliveredEmail(order, { returnDays }) {
  return statusEmail(order, {
    subject: `Order ${order.number} delivered — Vastranchal Studio`,
    heading: 'Delivered!',
    lines: [
      `Your order ${order.number} has been delivered. We hope you love it!`,
      `Not the right fit? You can ask for a return or exchange within ${returnDays} days.`,
    ],
    hindi: [
      `आपका ऑर्डर ${order.number} डिलीवर हो गया है। उम्मीद है आपको पसंद आएगा!`,
      `फ़िटिंग सही नहीं? ${returnDays} दिन के अंदर रिटर्न या बदलाव माँग सकते हैं।`,
    ],
  });
}

/**
 * "New order" for the team, at the store's email (Settings → Store). Has
 * what's needed to act (number, amount, payment, city), not the full
 * address: the admin panel has that behind a sign-in.
 */
export function sendNewOrderAlert(order, { to, adminUrl }) {
  const pay = PAYMENT_WORDS[order.payment.method].en;
  const units = order.items.reduce((n, i) => n + i.quantity, 0);
  const link = `${adminUrl}/orders?q=${encodeURIComponent(order.number)}`;
  const lines = [
    `Order ${order.number}: ${rupees(order.totals.total)} · ${pay}`,
    `${units} ${units === 1 ? 'piece' : 'pieces'} · ${order.address.city}, ${order.address.state}`,
    ...itemsText(order),
  ];
  const html = layout({
    heading: `New order ${escape(order.number)}`,
    paragraphs: lines.map(escape),
    button: { href: link, label: 'Open in admin' },
    after: ['Please confirm it in the admin panel.'],
    hindi: [
      `नया ऑर्डर ${escape(order.number)}: ${rupees(order.totals.total)} (${PAYMENT_WORDS[order.payment.method].hi})। एडमिन में कन्फ़र्म करें।`,
    ],
    footer: 'Vastranchal Studio admin · sent for every new order.',
  });
  return sendEmail({
    to,
    subject: `New order ${order.number} · ${rupees(order.totals.total)} · ${pay}`,
    text: [...lines, '', `Open: ${link}`].join('\n'),
    html,
  });
}

/**
 * Paid after the payment window closed, and the pieces had sold out
 * meanwhile: no order was made and every rupee goes back.
 */
export function sendPaymentReturnedEmail(order) {
  const first = firstName(order.contact.name);
  const amount = rupees(order.totals.total);
  const lines = [
    `Your payment of ${amount} reached us after the time to pay had run out, and the pieces had sold out by then, so no order was made.`,
    `We have sent the full ${amount} back to your original payment method. Banks usually show it in 5–7 working days.`,
  ];
  const hindi = [
    `आपका ${amount} का भुगतान समय खत्म होने के बाद पहुँचा, और तब तक सामान बिक चुका था, इसलिए ऑर्डर नहीं बना।`,
    `पूरे ${amount} आपके उसी पेमेंट तरीके में वापस भेज दिए गए हैं। बैंक में आने में आमतौर पर 5–7 कामकाजी दिन लगते हैं।`,
  ];
  const text = [`Hi ${first},`, '', ...lines, '', '— हिंदी में —', ...hindi].join('\n');
  const html = layout({
    heading: 'Your money is on its way back',
    paragraphs: [`Hi ${escape(first)},`, ...lines.map(escape)],
    button: { href: env.clientUrl, label: 'Visit the shop' },
    after: ['Sorry for the trouble. Questions? Just reply to this email.'],
    hindi: hindi.map(escape),
    footer: FOOTER,
  });
  return sendEmail({
    to: order.contact.email,
    subject: `Your ${amount} is being refunded — Vastranchal Studio`,
    text,
    html,
  });
}
