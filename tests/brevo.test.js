import { describe, expect, it, vi } from 'vitest';
import { createBrevoProvider, parseAddress } from '../src/services/email/brevo.js';

const message = {
  from: 'Vastranchal Studio <hello@shop.test>',
  to: 'riya@shop.test',
  subject: 'You are invited',
  text: 'Open the link',
};

const reply = (status, body) =>
  vi.fn(async () => ({ ok: status < 300, status, json: async () => body }));

describe('Brevo email', () => {
  it('reads "Name <email>" senders', () => {
    expect(parseAddress('Vastranchal Studio <hello@shop.test>')).toEqual({
      name: 'Vastranchal Studio',
      email: 'hello@shop.test',
    });
    expect(parseAddress('hello@shop.test')).toEqual({ email: 'hello@shop.test' });
  });

  it('sends with the API key and returns Brevo’s message id', async () => {
    const fetchImpl = reply(201, { messageId: '<abc@smtp-relay.brevo.com>' });
    const send = createBrevoProvider({ apiKey: 'test-key', fetchImpl });
    await expect(send(message)).resolves.toEqual({ id: '<abc@smtp-relay.brevo.com>' });

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init.headers['api-key']).toBe('test-key');
    expect(JSON.parse(init.body)).toEqual({
      sender: { name: 'Vastranchal Studio', email: 'hello@shop.test' },
      to: [{ email: 'riya@shop.test' }],
      subject: 'You are invited',
      textContent: 'Open the link',
    });
  });

  it('fails with Brevo’s reason, never the key', async () => {
    const send = createBrevoProvider({
      apiKey: 'secret-key',
      fetchImpl: reply(401, { code: 'unauthorized', message: 'Key not found' }),
    });
    const error = await send(message).catch((err) => err);
    expect(error.message).toBe('Brevo refused the email (401): Key not found');
    expect(error.message).not.toContain('secret-key');
  });
});
