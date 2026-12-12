import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { validate } from '../src/middlewares/validate.js';
import { AppError } from '../src/utils/AppError.js';
import { text } from '../src/utils/schemas.js';
import { errorApp } from './helpers/errorApp.js';

const Thing = mongoose.model(
  'ErrorTestThing',
  new mongoose.Schema({ slug: { type: String, unique: true } }),
);

const app = errorApp((a) => {
  a.post(
    '/things',
    validate({ body: z.object({ name: text(5), tags: z.array(text(3)) }) }),
    (req, res) => res.json({ ok: true, body: req.body }),
  );
  a.get('/app-error', () => {
    throw AppError.conflict('COUPON_CODE_TAKEN', 'Coupon code already exists', {
      field: 'code',
      params: { code: 'FESTIVE15' },
    });
  });
  a.post('/duplicate', async (req, res) => {
    await Thing.create({ slug: 'same' });
    await Thing.create({ slug: 'same' });
    res.json({ ok: true });
  });
  a.get('/bug', () => {
    throw new Error('database password is hunter2');
  });
});

describe('error responses', () => {
  it('turns a schema failure into its code, field and numbers', async () => {
    const res = await request(app)
      .post('/things')
      .send({ name: 'Too long', tags: ['ok'] });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({
      code: 'TEXT_TOO_LONG',
      field: 'name',
      params: { max: 5 },
    });
    expect(res.body.error.details).toEqual([
      expect.objectContaining({ field: 'name', code: 'TEXT_TOO_LONG', params: { max: 5 } }),
    ]);
  });

  it('lists every problem, nested fields with dots', async () => {
    const res = await request(app)
      .post('/things')
      .send({ name: '', tags: ['toolong'] });
    expect(res.body.error.details.map((d) => [d.field, d.code])).toEqual([
      ['name', 'FIELD_REQUIRED'],
      ['tags.0', 'TEXT_TOO_LONG'],
    ]);
  });

  it('trims and passes valid input on', async () => {
    const res = await request(app).post('/things').send({ name: '  Saree ', tags: [] });
    expect(res.status).toBe(200);
    expect(res.body.body.name).toBe('Saree');
  });

  it('sends an AppError with its field and params', async () => {
    const res = await request(app).get('/app-error');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: 'COUPON_CODE_TAKEN',
        message: 'Coupon code already exists',
        field: 'code',
        params: { code: 'FESTIVE15' },
      },
      requestId: 'test-request',
    });
  });

  it('turns a duplicate key into DUPLICATE on that field', async () => {
    await Thing.init();
    const res = await request(app).post('/duplicate');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'DUPLICATE', field: 'slug' });
  });

  it('hides the details of unexpected errors', async () => {
    const res = await request(app).get('/bug');
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(res.body.error.message).toBe('Something went wrong');
    expect(JSON.stringify(res.body.error.message)).not.toContain('hunter2');
  });
});
