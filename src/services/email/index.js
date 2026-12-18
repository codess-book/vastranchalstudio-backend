import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { createBrevoProvider } from './brevo.js';

/**
 * Every email the app sends (team invites, password resets, order mails)
 * goes through sendEmail(), so the provider can change without touching any
 * feature code. Providers:
 *   console: development. Prints the email (and its links) to the terminal.
 *   memory:  tests. Keeps sent emails in `outbox` to assert on.
 *   brevo:   real delivery (BREVO_API_KEY). Production refuses to start
 *            with anything else (src/config/env.js).
 */

/** Emails "sent" by the memory provider, newest last. */
export const outbox = [];
export const clearOutbox = () => outbox.splice(0, outbox.length);

const providers = {
  async console(message) {
    logger.info(
      { email: { to: message.to, subject: message.subject } },
      `Email (not sent, development)\n${message.text}`,
    );
    return { id: `console-${Date.now()}` };
  },
  async memory(message) {
    outbox.push(message);
    return { id: `memory-${outbox.length}` };
  },
  ...(env.email.brevoApiKey && { brevo: createBrevoProvider({ apiKey: env.email.brevoApiKey }) }),
};

/**
 * sendEmail({ to, subject, text, html?, replyTo? }). `text` is required: some
 * people read plain-text mail, and it is what development prints. replyTo:
 * where "Reply" goes (the shopper, on the team's copy of their message).
 * Resolves to { id } from the provider; rejects if the provider fails, so
 * the caller decides whether that should fail the request.
 */
export async function sendEmail({ to, subject, text, html, replyTo }) {
  if (!to || !subject || !text) throw new Error('sendEmail needs to, subject and text');
  const message = { from: env.email.from, to, subject, text, html, ...(replyTo && { replyTo }) };
  const result = await providers[env.email.provider](message);
  logger.debug({ email: { to, subject, id: result.id } }, 'Email sent');
  return result;
}
