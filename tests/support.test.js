import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/config/settings.js';
import { Notification } from '../src/modules/notifications/notification.model.js';
import { Settings } from '../src/modules/settings/settings.model.js';
import { ContactMessage } from '../src/modules/support/message.model.js';
import { clearOutbox, outbox } from '../src/services/email/index.js';
import { addMember, app, signedIn } from './helpers/admin.js';

const SHOP = 'http://localhost:5173';
const send = (body, origin = SHOP) =>
  request(app).post('/api/v1/store/messages').set('Origin', origin).send(body);
const tick = () => new Promise((resolve) => setTimeout(resolve, 300));
const codeOf = (res) => res.body.error?.code;

const message = {
  name: 'Priya Sharma',
  phone: '98765 43210',
  email: 'priya@mail.test',
  orderNumber: 'vs2612181234',
  topic: 'size',
  message: 'Is the M size kurta long enough for 5 ft 6?',
};

beforeEach(async () => {
  clearOutbox();
  await Settings.updateOne(
    { _id: 'store' },
    { $set: { 'sections.store': { ...DEFAULT_SETTINGS.store, email: 'team@shop.test' } } },
    { upsert: true },
  );
});

describe('the Contact page', () => {
  it('saves the message, emails the store (reply goes to the shopper) and the shopper, rings the bell', async () => {
    const res = await send(message);
    expect(res.status).toBe(201);
    const ticket = res.body.data.ticket;
    expect(ticket).toMatch(/^T\d{10}$/);

    const saved = await ContactMessage.findOne({ number: ticket }).lean();
    expect(saved).toMatchObject({
      phone: '9876543210',
      orderNumber: 'VS2612181234',
      topic: 'size',
      status: 'new',
    });

    await tick();
    const team = outbox.find((m) => m.to === 'team@shop.test');
    expect(team.replyTo).toBe('priya@mail.test');
    expect(team.text).toContain('Is the M size kurta long enough');
    expect(team.text).toContain('https://wa.me/919876543210');
    const copy = outbox.find((m) => m.to === 'priya@mail.test');
    expect(copy.text).toContain(ticket);

    const owner = await signedIn(await addMember());
    const bell = (await owner.get('/api/v1/admin/notifications')).body.data;
    expect(bell.items[0]).toMatchObject({
      type: 'contact_message',
      message: { number: ticket, topic: 'size' },
    });
    expect(await Notification.countDocuments()).toBe(1);
  });

  it('checks the fields, ignores bots quietly and only takes messages from the shop', async () => {
    expect(codeOf(await send({ ...message, message: 'hi' }))).toBe('MESSAGE_TOO_SHORT');
    expect(codeOf(await send({ ...message, phone: '12345' }))).toBe('PHONE_FORMAT');
    expect(codeOf(await send({ ...message, topic: 'nonsense' }))).toBe('TOPIC_REQUIRED');
    expect((await send(message, 'https://evil.test')).status).toBe(403);

    const bot = await send({ ...message, website: 'http://spam.test' });
    expect(bot.status).toBe(201);
    expect(await ContactMessage.countDocuments()).toBe(0);
    await tick();
    expect(outbox).toHaveLength(0);

    // No email given: still saved, only the store is emailed.
    await send({ ...message, email: '' });
    await tick();
    expect(outbox.map((m) => m.to)).toEqual(['team@shop.test']);
    expect(outbox[0].replyTo).toBeUndefined();
  });

  it('is an inbox for the team: new first, marked replied or closed by someone', async () => {
    const first = (await send(message)).body.data.ticket;
    await send({ ...message, topic: 'returns' });
    const staff = await signedIn(await addMember({ email: 's@shop.test', role: 'staff' }));

    const inbox = (await staff.get('/api/v1/admin/messages')).body.data;
    expect(inbox.counts).toEqual({ new: 2, replied: 0, closed: 0, all: 2 });
    expect(inbox.items).toHaveLength(2);

    const done = await staff
      .put(`/api/v1/admin/messages/${first}/status`)
      .send({ status: 'replied' });
    expect(done.body.data).toMatchObject({
      status: 'replied',
      handledBy: { name: expect.any(String) },
    });
    const after = (await staff.get('/api/v1/admin/messages')).body.data;
    expect(after.counts).toMatchObject({ new: 1, replied: 1 });
    expect((await staff.get(`/api/v1/admin/messages/${first}`)).body.data.message).toContain(
      'M size',
    );
    expect((await staff.get('/api/v1/admin/messages/T0000000000')).status).toBe(404);
  });
});
