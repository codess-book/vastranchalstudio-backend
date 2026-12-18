/**
 * Brevo (brevo.com) transactional email over its HTTPS API: no SMTP, so it
 * works on hosts that block mail ports, and no package to install.
 * Docs: https://developers.brevo.com/reference/sendtransacemail
 */
const ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 10_000;

/** "Vastranchal Studio <hello@shop.com>" → { name, email } */
export function parseAddress(address) {
  const match = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(address);
  return match ? { name: match[1] || undefined, email: match[2] } : { email: address.trim() };
}

export function createBrevoProvider({ apiKey, fetchImpl = fetch }) {
  return async function brevo({ from, to, subject, text, html, replyTo }) {
    const res = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: parseAddress(from),
        to: [{ email: to }],
        subject,
        textContent: text,
        ...(html && { htmlContent: html }),
        ...(replyTo && { replyTo: { email: replyTo } }),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      // Brevo's own words (e.g. "unauthorized", "sender not valid"); never the key.
      const error = new Error(
        `Brevo refused the email (${res.status}): ${body.message ?? 'no reason'}`,
      );
      error.provider = { status: res.status, code: body.code };
      throw error;
    }
    return { id: body.messageId };
  };
}
