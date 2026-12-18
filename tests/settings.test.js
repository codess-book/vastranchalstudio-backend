import { describe, expect, it, beforeEach } from 'vitest';
import request from 'supertest';
import { addMember, app, signedIn } from './helpers/admin.js';

const URL = '/api/v1/admin/settings';

describe('store settings', () => {
  let owner;
  beforeEach(async () => {
    owner = await signedIn(await addMember());
  });

  it('starts with the store defaults, readable by anyone on the team', async () => {
    const staff = await signedIn(await addMember({ email: 's@shop.test', role: 'staff' }));
    const res = await staff.get(URL);
    expect(res.status).toBe(200);
    expect(res.body.data.shipping).toMatchObject({ freeShippingMin: 999, codEnabled: true });
    expect(Object.keys(res.body.data)).toEqual([
      'store',
      'legal',
      'shipping',
      'returns',
      'topBar',
      'customers',
      'pricing',
    ]);
    // Only the owner may change them.
    const put = await staff.put(`${URL}/shipping`).send(res.body.data.shipping);
    expect(put.status).toBe(403);
    expect(put.body.error.code).toBe('SETTINGS_OWNER_ONLY');
  });

  it('saves a section, tidying what was typed', async () => {
    const res = await owner.put(`${URL}/store`).send({
      name: 'Vastranchal Studio',
      website: 'https://VastranchalStudio.com/',
      phone: '+91 91311 98203',
      whatsapp: '09131198203',
      email: 'Hello@Shop.test',
      instagram: 'https://www.instagram.com/vastranchal.studio/',
      supportHours: '10 to 7',
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      website: 'vastranchalstudio.com',
      phone: '9131198203',
      whatsapp: '9131198203',
      email: 'hello@shop.test',
      instagram: 'vastranchal.studio',
    });
    const saved = (await owner.get(URL)).body.data;
    expect(saved.store.instagram).toBe('vastranchal.studio');
    // Other sections keep their values.
    expect(saved.shipping.shippingFee).toBe(79);

    const days = await owner.put(`${URL}/returns`).send({
      returnDays: '10',
      exchanges: false,
      refundDays: '5 to 7',
    });
    expect(days.body.data).toEqual({ returnDays: 10, exchanges: false, refundDays: '5–7' });
  });

  it('explains what is wrong, with the numbers', async () => {
    const shipping = (await owner.get(URL)).body.data.shipping;
    const cases = [
      [{ ...shipping, codLimit: 50 }, 'NUMBER_BETWEEN', 'codLimit', { min: 500, max: 100000 }],
      [{ ...shipping, shippingFee: 7.5 }, 'NUMBER_WHOLE', 'shippingFee'],
      [{ ...shipping, deliveryDays: 'soon' }, 'DAYS_FORMAT', 'deliveryDays'],
      [{ ...shipping, deliveryDays: '7-3' }, 'DAYS_ORDER', 'deliveryDays'],
    ];
    for (const [body, code, field, params] of cases) {
      const res = await owner.put(`${URL}/shipping`).send(body);
      expect(res.status, code).toBe(422);
      expect(res.body.error).toMatchObject({ code, field, ...(params && { params }) });
    }
    const top = await owner.put(`${URL}/topBar`).send({ messages: ['a', 'b', 'c', 'd', 'e'] });
    expect(top.body.error).toMatchObject({ code: 'TOPBAR_MESSAGES_MAX', params: { max: 4 } });
    expect((await owner.put(`${URL}/nope`).send({})).body.error.code).toBe(
      'SETTINGS_SECTION_UNKNOWN',
    );
  });

  it('checks the business address and that the GSTIN matches its state', async () => {
    const legal = {
      businessName: 'Vastranchal Studio',
      gstin: '',
      address: { line1: 'Shop 4', line2: '', city: '', state: '', pincode: '' },
      grievanceName: '',
      grievanceEmail: '',
    };
    const half = await owner.put(`${URL}/legal`).send(legal);
    expect(half.body.error).toMatchObject({ code: 'CITY_REQUIRED', field: 'address.city' });

    const full = {
      ...legal,
      gstin: '27ABCDE1234F1Z5',
      address: {
        line1: 'Shop 4',
        line2: '',
        city: 'Indore',
        state: 'Madhya Pradesh',
        pincode: '452001',
      },
    };
    const wrongState = await owner.put(`${URL}/legal`).send(full);
    expect(wrongState.body.error).toMatchObject({
      code: 'GSTIN_STATE',
      field: 'gstin',
      params: { state: 'Madhya Pradesh', code: '23' },
    });
    const ok = await owner.put(`${URL}/legal`).send({ ...full, gstin: '23abcde1234f1z5' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.gstin).toBe('23ABCDE1234F1Z5');
  });

  it('keeps the price helper costs for the team, never for the shop', async () => {
    const saved = await owner
      .put(`${URL}/pricing`)
      .send({ gatewayPercent: '2.357', shipCost: '65', packCost: 15, roundTo: '49' });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toEqual({
      gatewayPercent: 2.36,
      shipCost: 65,
      packCost: 15,
      roundTo: '49',
    });
    const bad = await owner
      .put(`${URL}/pricing`)
      .send({ gatewayPercent: 40, shipCost: 65, packCost: 15, roundTo: '49' });
    expect(bad.status).toBe(422);
    const shop = await request(app).get('/api/v1/store/settings');
    expect(shop.body.data.pricing).toBeUndefined();
  });
});
