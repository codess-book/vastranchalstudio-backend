import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { sendEmail } from './email/index.js';

/**
 * Tells the developer by email when something breaks on the live site, so
 * nobody finds out from a customer. Goes to ALERT_EMAIL (empty = off).
 *
 * The same problem is sent once an hour and at most MAX_AN_HOUR emails go out
 * in total, so a bad day can't use up the email plan the shop's own order
 * emails need. No request body, cookie or address is ever included.
 */
const HOUR = 3_600_000;
const MAX_AN_HOUR = 6;
const lastSent = new Map();
let sentAt = [];

export function resetAlerts() {
  lastSent.clear();
  sentAt = [];
}

/** Never throws and never keeps a request waiting. Resolves to whether an email went out. */
export async function alertDeveloper(title, err, details = {}) {
  if (!env.alertEmail) return false;
  const now = Date.now();
  const key = `${title}|${err?.code ?? ''}|${err?.message ?? ''}`.slice(0, 300);
  sentAt = sentAt.filter((t) => now - t < HOUR);
  if (now - (lastSent.get(key) ?? 0) < HOUR || sentAt.length >= MAX_AN_HOUR) return false;
  if (lastSent.size > 200) lastSent.clear();
  lastSent.set(key, now);
  sentAt.push(now);

  const text = [
    title,
    '',
    ...Object.entries(details).map(([name, value]) => `${name}: ${value}`),
    `Time: ${new Date(now).toISOString()}`,
    '',
    String(err?.stack ?? err?.message ?? err).slice(0, 3000),
    '',
    'The same problem is not emailed again for an hour. See the server logs for more.',
  ].join('\n');
  try {
    await sendEmail({
      to: env.alertEmail,
      subject: `[Vastranchal ${env.nodeEnv}] ${title}`.slice(0, 150),
      text,
    });
    return true;
  } catch (error) {
    logger.error({ err: error }, 'Alert email failed');
    return false;
  }
}
