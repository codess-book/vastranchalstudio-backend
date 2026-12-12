import { describe, expect, it } from 'vitest';
import { outbox, sendEmail } from '../src/services/email/index.js';

describe('sendEmail', () => {
  it('sends through the configured provider with the store as sender', async () => {
    const result = await sendEmail({
      to: 'riya@example.com',
      subject: 'You’re invited',
      text: 'Join the team: http://localhost:5174/invite/abc',
    });
    expect(result.id).toBeTruthy();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      to: 'riya@example.com',
      from: 'Vastranchal Studio <no-reply@vastranchalstudio.com>',
    });
  });

  it('refuses an email without a plain-text body', async () => {
    await expect(sendEmail({ to: 'a@b.com', subject: 'Hi', html: '<p>Hi</p>' })).rejects.toThrow();
    expect(outbox).toHaveLength(0);
  });
});
