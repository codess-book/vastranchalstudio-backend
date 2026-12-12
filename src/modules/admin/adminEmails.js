import { env } from '../../config/env.js';
import { sendEmail } from '../../services/email/index.js';

/**
 * Emails to team members, in English with a Hindi part (the admin speaks
 * both). Each has a plain-text version (required) and a simple branded HTML
 * one. The token goes after # in links: browsers never send that part to any
 * server or in the Referer header, so it stays out of logs and analytics.
 */
const firstName = (name) => name.split(' ')[0];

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

// Names come from people: never put them into HTML unescaped.
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  );

/** A plain branded layout that renders the same in Gmail, Outlook and phones. */
function layout({ heading, paragraphs, button, after, hindi }) {
  const p = (html) =>
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#3b2f2a">${html}</p>`;
  return `<!DOCTYPE html>
<html lang="en"><body style="margin:0;padding:24px 12px;background:#f6f1ea;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff">
<tr><td style="background:#211915;padding:22px 28px;color:#e3c993;font-family:Georgia,serif;font-size:20px;letter-spacing:1px">Vastranchal Studio</td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 18px;font-family:Georgia,serif;font-weight:normal;font-size:24px;color:#211915">${heading}</h1>
${paragraphs.map(p).join('\n')}
<table role="presentation" cellspacing="0" cellpadding="0" style="margin:8px 0 22px"><tr><td style="background:#211915">
<a href="${escape(button.href)}" style="display:inline-block;padding:13px 26px;color:#e3c993;font-size:15px;text-decoration:none;font-weight:bold">${button.label}</a>
</td></tr></table>
<p style="margin:0 0 16px;font-size:12px;line-height:1.6;color:#8a7d75">Button not working? Copy this link into your browser:<br><span style="word-break:break-all">${escape(button.href)}</span></p>
${after.map(p).join('\n')}
<div lang="hi" style="margin-top:26px;padding-top:18px;border-top:1px solid #eadfd3">
${hindi.map(p).join('\n')}
</div>
</td></tr>
<tr><td style="padding:16px 28px;background:#f6f1ea;font-size:12px;color:#8a7d75">Vastranchal Studio · team email. Shoppers never get this email.</td></tr>
</table></body></html>`;
}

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
