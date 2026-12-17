import { env } from '../../config/env.js';
import { sendEmail } from '../../services/email/index.js';
import { escape, layout } from '../../services/email/layout.js';

/**
 * Return emails to shoppers, in English with a Hindi part, like the order
 * emails. The button opens the order in the shopper's own account.
 */
const FOOTER = 'Vastranchal Studio · you get this because you asked for a return.';
const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
const firstName = (name) => name.split(' ')[0];
const orderLink = (order) => `${env.clientUrl}/account/orders/${order.number}`;
const piece = (r) => `${r.item.name} (${r.item.size}) × ${r.item.quantity}`;

/** Why the team turned it down, in words the shopper reads (codes in config/returns.js). */
const REJECT_WORDS = {
  worn: {
    en: 'the tags were removed or the piece has been worn',
    hi: 'टैग हटाए गए थे या कपड़ा पहना गया है',
  },
  late: { en: 'it was asked for after the return window', hi: 'रिटर्न का समय निकल चुका था' },
  wrong_item: { en: 'a different item was sent back', hi: 'कोई दूसरा सामान वापस आया' },
  damaged_after: {
    en: 'the piece was damaged after delivery',
    hi: 'डिलीवरी के बाद कपड़ा ख़राब हुआ',
  },
  other: { en: 'it does not meet our return policy', hi: 'यह हमारी रिटर्न पॉलिसी में नहीं आता' },
};

function send(order, { subject, heading, lines, hindi }) {
  const first = firstName(order.contact.name);
  const link = orderLink(order);
  const text = [
    `Hi ${first},`,
    '',
    ...lines,
    `See your order: ${link}`,
    '',
    '— हिंदी में —',
    ...hindi,
  ].join('\n');
  const html = layout({
    heading: escape(heading),
    paragraphs: [`Hi ${escape(first)},`, ...lines.map(escape)],
    button: { href: link, label: 'View my order' },
    after: ['Questions? Just reply to this email or message us on WhatsApp.'],
    hindi: hindi.map(escape),
    footer: FOOTER,
  });
  return sendEmail({ to: order.contact.email, subject, text, html });
}

const refundWhere = (r) =>
  r.refundTo === 'upi'
    ? { en: `to your UPI ID ${r.upi}`, hi: `आपकी UPI ID ${r.upi} पर` }
    : { en: 'to your original payment method', hi: 'आपके भुगतान के तरीके पर' };

/** "We've got your return request" (one email for everything asked together). */
export function sendReturnRequestedEmail(order, returns) {
  const total = returns.reduce((n, r) => n + r.refundAmount, 0);
  const where = refundWhere(returns[0]);
  return send(order, {
    subject: `Return request received for order ${order.number} — Vastranchal Studio`,
    heading: 'We’ve got your return request',
    lines: [
      `We’ve got your request to return from order ${order.number}:`,
      ...returns.map((r) => `• ${piece(r)} — return ${r.number}`),
      'We’ll review it within a day and email you when the pickup is booked. Please keep the piece unused, with its tags, in its packing.',
      total ? `Refund after the quality check: ${rupees(total)}, ${where.en}.` : '',
    ].filter(Boolean),
    hindi: [
      `ऑर्डर ${order.number} के रिटर्न की आपकी रिक्वेस्ट हमें मिल गई है।`,
      'हम एक दिन में देखकर पिकअप की जानकारी ईमेल करेंगे। कपड़ा बिना पहने, टैग के साथ रखें।',
      total ? `जाँच के बाद ${rupees(total)} का रिफ़ंड ${where.hi} भेजा जाएगा।` : '',
    ].filter(Boolean),
  });
}

/** "Return approved: the courier will pick it up" */
export function sendReturnApprovedEmail(order, r) {
  return send(order, {
    subject: `Return ${r.number} approved — Vastranchal Studio`,
    heading: 'Your return is approved',
    lines: [
      `Your return ${r.number} (${piece(r)}) is approved.`,
      'Our courier partner will pick it up from your address in 1–3 working days. Please keep it packed, with the tags on.',
    ],
    hindi: [
      `आपका रिटर्न ${r.number} मंज़ूर हो गया है।`,
      'हमारा कूरियर 1–3 कामकाजी दिनों में आपके पते से सामान ले जाएगा। कपड़ा टैग के साथ पैक रखें।',
    ],
  });
}

/** "Your refund is on its way" (online) / "Your refund is sent" (UPI). */
export function sendReturnRefundEmail(order, r) {
  const where = refundWhere(r);
  const upi = r.refundTo === 'upi';
  const failed = r.refund?.status === 'failed';
  return send(order, {
    subject: `Refund for return ${r.number} — Vastranchal Studio`,
    heading: upi ? 'Your refund is sent' : 'Your refund is on its way',
    lines: [
      `We’ve checked your return ${r.number} (${piece(r)}). Thank you!`,
      upi
        ? `${rupees(r.refundAmount)} has been sent ${where.en}.${r.refund?.reference ? ` UPI reference: ${r.refund.reference}.` : ''}`
        : failed
          ? `Your refund of ${rupees(r.refundAmount)} is being processed ${where.en}. It may take a little longer than usual; we’ll make sure it reaches you.`
          : `${rupees(r.refundAmount)} is on its way ${where.en}. Banks usually take 5–7 working days to show it.`,
    ],
    hindi: [
      `हमने आपका रिटर्न ${r.number} जाँच लिया है। धन्यवाद!`,
      upi
        ? `${rupees(r.refundAmount)} ${where.hi} भेज दिए गए हैं।`
        : `${rupees(r.refundAmount)} का रिफ़ंड ${where.hi} भेजा गया है। बैंक में दिखने में 5–7 कामकाजी दिन लगते हैं।`,
    ],
  });
}

/** "We can't accept this return" */
export function sendReturnRejectedEmail(order, r) {
  const why = REJECT_WORDS[r.rejection.reason] ?? REJECT_WORDS.other;
  const atStudio = r.history.some((h) => h.status === 'picked_up');
  return send(order, {
    subject: `About your return ${r.number} — Vastranchal Studio`,
    heading: 'We couldn’t accept this return',
    lines: [
      `We’re sorry, we can’t accept your return ${r.number} (${piece(r)}): ${why.en}.`,
      r.rejection.message ? r.rejection.message : '',
      atStudio ? 'We’ll send the piece back to you.' : '',
    ].filter(Boolean),
    hindi: [
      `माफ़ कीजिए, आपका रिटर्न ${r.number} स्वीकार नहीं हो सका: ${why.hi}।`,
      atStudio ? 'हम कपड़ा आपको वापस भेज देंगे।' : '',
    ].filter(Boolean),
  });
}
