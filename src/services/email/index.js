import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

/**
 * Every email the app sends (team invites, password resets, order mails)
 * goes through sendEmail(), so the provider can change without touching any
 * feature code. Providers:
 *   console: development. Prints the email (and its links) to the terminal.
 *   memory:  tests. Keeps sent emails in `outbox` to assert on.
 * A real provider (Brevo, Resend, SES) is added here when the client picks
 * one; production refuses to start without it (src/config/env.js).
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
};

/**
 * sendEmail({ to, subject, text, html? }). `text` is required: some people
 * read plain-text mail, and it is what development prints.
 * Resolves to { id } from the provider; rejects if the provider fails, so
 * the caller decides whether that should fail the request.
 */
export async function sendEmail({ to, subject, text, html }) {
  if (!to || !subject || !text) throw new Error('sendEmail needs to, subject and text');
  const message = { from: env.email.from, to, subject, text, html };
  const result = await providers[env.email.provider](message);
  logger.debug({ email: { to, subject, id: result.id } }, 'Email sent');
  return result;
}
