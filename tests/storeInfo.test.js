import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { Coupon } from '../src/modules/coupons/coupon.model.js';
import { app } from './helpers/admin.js';

const API = '/api/v1/store';

describe('store settings and coupons', () => {
  beforeEach(async () => {
    await Coupon.create([
      {
        code: 'WELCOME10',
        type: 'percent',
        value: 10,
        maxDiscount: 500,
        minOrder: 1499,
        firstOrderOnly: true,
      },
      { code: 'FLAT500', type: 'flat', value: 500, minOrder: 4999 },
      { code: 'SECRET', type: 'shipping', showInBag: false },
      { code: 'OFF', type: 'flat', value: 100, active: false },
      { code: 'OLD', type: 'flat', value: 100, endsOn: '2020-01-01' },
    ]);
  });

  it('sends the settings the shop needs, without team-only parts', async () => {
    const res = await request(app).get(`${API}/settings`);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data).sort()).toEqual(
      ['legal', 'returns', 'shipping', 'store', 'topBar'].sort(),
    );
    expect(res.body.data.shipping.freeShippingMin).toBe(999);
  });

  it('lists only live coupons the team shows in the bag, described in words', async () => {
    const res = await request(app).get(`${API}/coupons`);
    expect(res.body.data.map((c) => c.code).sort()).toEqual(['FLAT500', 'WELCOME10']);
    expect(res.body.data.find((c) => c.code === 'WELCOME10')).toMatchObject({
      title: '10% off your first order',
      detail: 'Up to ₹500 off on orders above ₹1,499.',
    });
  });

  it('checks a typed code against the bag total', async () => {
    const check = (code, subtotal) =>
      request(app).post(`${API}/coupons/check`).send({ code, subtotal });
    const ok = await check(' secret ', 200);
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ code: 'SECRET', type: 'shipping' });

    const short = await check('FLAT500', 4000);
    expect(short.body.error).toMatchObject({
      code: 'COUPON_MIN_ORDER',
      message: 'Add ₹999 more to use FLAT500.',
    });
    expect((await check('OFF', 9000)).body.error.code).toBe('COUPON_INVALID');
    expect((await check('OLD', 9000)).body.error.code).toBe('COUPON_INVALID');
    expect((await check('NOPE', 9000)).status).toBe(422);
  });
});
