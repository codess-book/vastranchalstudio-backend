import { env } from '../../config/env.js';
import { sendEmail } from '../../services/email/index.js';

/**
 * Emails to team members. The token goes after # in the link: browsers never
 * send that part to any server or in the Referer header, so it stays out of
 * logs and analytics.
 */
const firstName = (name) => name.split(' ')[0];

export function sendInviteEmail({ to, name, invitedByName, token, days }) {
  const link = `${env.adminUrl}/invite#${token}`;
  return sendEmail({
    to,
    subject: 'You are invited to the Vastranchal Studio admin',
    text: [
      `Hi ${firstName(name)},`,
      '',
      `${invitedByName} added you to the Vastranchal Studio admin.`,
      'Open this link to choose your password and sign in:',
      '',
      link,
      '',
      `The link works once and stops working in ${days} days.`,
      'If you were not expecting this, you can ignore this email.',
    ].join('\n'),
  });
}

export function sendPasswordResetEmail({ to, name, token, minutes }) {
  const link = `${env.adminUrl}/reset-password#${token}`;
  return sendEmail({
    to,
    subject: 'Reset your Vastranchal Studio admin password',
    text: [
      `Hi ${firstName(name)},`,
      '',
      'Someone asked to reset the password of your Vastranchal Studio admin account.',
      'Open this link to choose a new one:',
      '',
      link,
      '',
      `The link works once and stops working in ${minutes} minutes.`,
      'If it was not you, ignore this email: your password stays the same.',
    ].join('\n'),
  });
}
