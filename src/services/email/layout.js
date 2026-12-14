/**
 * The branded email layout shared by team and shopper emails: English first,
 * then a Hindi part. Plain tables and inline styles, so it renders the same in
 * Gmail, Outlook and phones. Every value put in must already be escaped,
 * except the fixed strings written in code.
 */

// Names come from people: never put them into HTML unescaped.
export const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  );

/** footer: one line at the bottom saying who the email is for. */
export function layout({ heading, paragraphs, button, after, hindi, footer }) {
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
<tr><td style="padding:16px 28px;background:#f6f1ea;font-size:12px;color:#8a7d75">${footer}</td></tr>
</table></body></html>`;
}
