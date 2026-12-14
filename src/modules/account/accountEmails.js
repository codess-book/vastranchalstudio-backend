import { env } from '../../config/env.js';
import { sendEmail } from '../../services/email/index.js';
import { escape, layout } from '../../services/email/layout.js';

/**
 * Emails to shoppers, in English with a Hindi part (the shop speaks both).
 * The token goes after # in links, so it never reaches a server log.
 */
const FOOTER = 'Vastranchal Studio · you get this because you have an account with us.';
const firstName = (name) => name.split(' ')[0];

export function sendPasswordResetEmail({ to, name, token, minutes }) {
  const link = `${env.clientUrl}/reset-password#${token}`;
  const first = firstName(name);

  const text = [
    `Hi ${first},`,
    '',
    'Someone asked to reset the password of your Vastranchal Studio account.',
    `Choose a new one here (the link works once, for ${minutes} minutes):`,
    link,
    '',
    'Not you? Ignore this email: your password stays the same.',
    '',
    '— हिंदी में —',
    `नमस्ते ${first},`,
    'आपके Vastranchal Studio अकाउंट का पासवर्ड बदलने की रिक्वेस्ट आई है।',
    `ऊपर दिए लिंक से नया पासवर्ड बनाएं (लिंक एक ही बार और ${minutes} मिनट तक चलेगा)।`,
    'आपने नहीं मांगा? इस ईमेल को छोड़ दें, आपका पासवर्ड वही रहेगा।',
  ].join('\n');

  const html = layout({
    heading: 'Reset your password',
    paragraphs: [
      `Hi ${escape(first)}, someone asked to reset the password of your Vastranchal Studio account.`,
    ],
    button: { href: link, label: 'Choose a new password' },
    after: [
      `The link works once, for ${minutes} minutes.`,
      'Not you? Ignore this email: your password stays the same.',
    ],
    hindi: [
      `नमस्ते ${escape(first)}, आपके Vastranchal Studio अकाउंट का पासवर्ड बदलने की रिक्वेस्ट आई है।`,
      `ऊपर दिए बटन से नया पासवर्ड बनाएं। लिंक एक ही बार और ${minutes} मिनट तक चलेगा।`,
      'आपने नहीं मांगा? इस ईमेल को छोड़ दें, आपका पासवर्ड वही रहेगा।',
    ],
    footer: FOOTER,
  });

  return sendEmail({ to, subject: 'Reset your Vastranchal Studio password', text, html });
}
