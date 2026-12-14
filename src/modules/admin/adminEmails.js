import { env } from '../../config/env.js';
import { sendEmail } from '../../services/email/index.js';
import { escape, layout as brandedLayout } from '../../services/email/layout.js';

/**
 * Emails to team members, in English with a Hindi part (the admin speaks
 * both). Each has a plain-text version (required) and a simple branded HTML
 * one. The token goes after # in links: browsers never send that part to any
 * server or in the Referer header, so it stays out of logs and analytics.
 */
const firstName = (name) => name.split(' ')[0];

const TEAM_FOOTER = 'Vastranchal Studio · team email. Shoppers never get this email.';
const layout = (parts) => brandedLayout({ ...parts, footer: TEAM_FOOTER });

const ROLES = {
  super_admin: {
    en: 'Owner',
    hi: 'मालिक',
    can: 'everything, including the team and store settings',
    canHi: 'सब कुछ, टीम और स्टोर सेटिंग्स समेत',
  },
  manager: {
    en: 'Manager',
    hi: 'मैनेजर',
    can: 'run the store: products, orders, returns, the website and coupons',
    canHi: 'स्टोर चलाना: प्रोडक्ट, ऑर्डर, रिटर्न, वेबसाइट और कूपन',
  },
  staff: {
    en: 'Staff',
    hi: 'स्टाफ़',
    can: 'pack and ship orders, handle returns and look up customers',
    canHi: 'ऑर्डर पैक और शिप करना, रिटर्न संभालना और ग्राहक देखना',
  },
};

export function sendInviteEmail({ to, name, role, invitedByName, token, days }) {
  const link = `${env.adminUrl}/invite#${token}`;
  const login = `${env.adminUrl}/login`;
  const r = ROLES[role];
  const first = firstName(name);

  const text = [
    `Hi ${first},`,
    '',
    `${invitedByName} has added you to the Vastranchal Studio team as ${r.en}.`,
    `You will be able to ${r.can}.`,
    '',
    `Choose your password here (the link works once, for ${days} days):`,
    link,
    '',
    `After that, sign in any time at ${login}`,
    `Your sign-in email: ${to}`,
    '',
    'Not expecting this? Just ignore this email.',
    '',
    '— हिंदी में —',
    `नमस्ते ${first},`,
    `${invitedByName} ने आपको Vastranchal Studio टीम में ${r.hi} के रूप में जोड़ा है।`,
    `आप ये कर पाएंगे: ${r.canHi}।`,
    `ऊपर दिए लिंक से अपना पासवर्ड बनाएं (लिंक एक ही बार और ${days} दिन तक चलेगा)।`,
  ].join('\n');

  const html = layout({
    heading: `Welcome to the team, ${escape(first)}`,
    paragraphs: [
      `${escape(invitedByName)} has added you to the Vastranchal Studio team as <b>${r.en}</b>.`,
      `You will be able to ${r.can}.`,
    ],
    button: { href: link, label: 'Choose your password' },
    after: [
      `The link works once, for ${days} days. After that, sign in any time at <a href="${escape(login)}" style="color:#8a5a2b">${escape(login)}</a> with <b>${escape(to)}</b>.`,
      'Not expecting this? Just ignore this email.',
    ],
    hindi: [
      `नमस्ते ${escape(first)},`,
      `${escape(invitedByName)} ने आपको Vastranchal Studio टीम में <b>${r.hi}</b> के रूप में जोड़ा है। आप ये कर पाएंगे: ${r.canHi}।`,
      `ऊपर दिए बटन से अपना पासवर्ड बनाएं। लिंक एक ही बार और ${days} दिन तक चलेगा।`,
    ],
  });

  return sendEmail({
    to,
    subject: `${firstName(invitedByName)} added you to the Vastranchal Studio team`,
    text,
    html,
  });
}

export function sendPasswordResetEmail({ to, name, token, minutes }) {
  const link = `${env.adminUrl}/reset-password#${token}`;
  const first = firstName(name);

  const text = [
    `Hi ${first},`,
    '',
    'Someone asked to reset your Vastranchal Studio team password.',
    `Choose a new one here (the link works once, for ${minutes} minutes):`,
    link,
    '',
    'Not you? Ignore this email: your password stays the same.',
    '',
    '— हिंदी में —',
    `नमस्ते ${first},`,
    'आपके Vastranchal Studio टीम पासवर्ड को बदलने की रिक्वेस्ट आई है।',
    `ऊपर दिए लिंक से नया पासवर्ड बनाएं (लिंक एक ही बार और ${minutes} मिनट तक चलेगा)।`,
    'आपने नहीं मांगा? इस ईमेल को छोड़ दें, आपका पासवर्ड वही रहेगा।',
  ].join('\n');

  const html = layout({
    heading: 'Reset your password',
    paragraphs: [
      `Hi ${escape(first)}, someone asked to reset your Vastranchal Studio team password.`,
    ],
    button: { href: link, label: 'Choose a new password' },
    after: [
      `The link works once, for ${minutes} minutes.`,
      'Not you? Ignore this email: your password stays the same.',
    ],
    hindi: [
      `नमस्ते ${escape(first)}, आपके Vastranchal Studio टीम पासवर्ड को बदलने की रिक्वेस्ट आई है।`,
      `ऊपर दिए बटन से नया पासवर्ड बनाएं। लिंक एक ही बार और ${minutes} मिनट तक चलेगा।`,
      'आपने नहीं मांगा? इस ईमेल को छोड़ दें, आपका पासवर्ड वही रहेगा।',
    ],
  });

  return sendEmail({ to, subject: 'Reset your Vastranchal Studio team password', text, html });
}
