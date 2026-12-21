import request from 'supertest';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clientIp } from '../src/middlewares/clientIp.js';

/** env is read once, so each test loads the modules again with its own values. */
async function load(alertEmail) {
  vi.resetModules();
  vi.stubEnv('ALERT_EMAIL', alertEmail);
  const alerts = await import('../src/services/alerts.js');
  const { outbox } = await import('../src/services/email/index.js');
  return { ...alerts, outbox };
}

describe('alerts to the developer', () => {
  beforeEach(() => vi.useRealTimers());
  afterEach(() => vi.unstubAllEnvs());

  it('emails a problem once an hour, and never more than 6 in all', async () => {
    const { alertDeveloper, outbox } = await load('dev@mail.test');
    expect(await alertDeveloper('Error on the server', new Error('boom'))).toBe(true);
    expect(await alertDeveloper('Error on the server', new Error('boom'))).toBe(false);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ to: 'dev@mail.test' });
    expect(outbox[0].text).toContain('boom');
    for (let i = 0; i < 20; i += 1) await alertDeveloper('Error', new Error(`other ${i}`));
    expect(outbox).toHaveLength(6);
  });

  it('is off without an address', async () => {
    const { alertDeveloper, outbox } = await load('');
    expect(await alertDeveloper('Error on the server', new Error('boom'))).toBe(false);
    expect(outbox).toHaveLength(0);
  });
});

describe('the address used for rate limits', () => {
  const app = express();
  app.use(clientIp, (req, res) => res.json({ ip: req.ip }));

  it('is the one Cloudflare writes, and ignores nonsense', async () => {
    const real = await request(app).get('/').set('CF-Connecting-IP', '203.0.113.7');
    expect(real.body.ip).toBe('203.0.113.7');
    const v6 = await request(app).get('/').set('CF-Connecting-IP', '2001:db8::1');
    expect(v6.body.ip).toBe('2001:db8::1');
    const bad = await request(app).get('/').set('CF-Connecting-IP', 'not-an-ip');
    expect(bad.body.ip).toMatch(/127\.0\.0\.1/);
  });
});
