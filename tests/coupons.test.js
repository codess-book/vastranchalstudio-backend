import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addMember, signedIn } from './helpers/admin.js';

const URL = '/api/v1/admin/coupons';

const DAY = 86_400_000;
const day = (offset) =>
  new Date(Date.now() + 5.5 * 3_600_000 + offset * DAY).toISOString().slice(0, 10);

const coupon = (overrides = {}) => ({
  code: 'welcome10',
  type: 'percent',
  value: 10,
  maxDiscount: 500,
  minOrder: 1499,
  startsOn: '',
  endsOn: '',
  usageLimit: '',
  oncePerCustomer: true,
  firstOrderOnly: true,
  showInBag: true,
  active: true,
  ...overrides,
});

describe('coupons', () => {
  let owner;
  beforeEach(async () => {
    owner = await signedIn(await addMember());
  });

  it('creates a code, tidied, and shows whether it works today', async () => {
    const res = await owner.post(URL).send(coupon({ code: ' welcome 10 ' }));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      code: 'WELCOME10',
      value: 10,
      usageLimit: null,
      used: 0,
      sales: 0,
      state: { id: 'live', live: true },
    });
    const taken = await owner.post(URL).send(coupon());
    expect(taken.status).toBe(409);
    expect(taken.body.error).toMatchObject({ code: 'COUPON_CODE_TAKEN', field: 'code' });
  });

  it('lists by tab and search, with counts', async () => {
    await owner.post(URL).send(coupon());
    await owner.post(URL).send(coupon({ code: 'LATER', startsOn: day(5) }));
    await owner.post(URL).send(coupon({ code: 'OLD', startsOn: day(-30), endsOn: day(-1) }));
    await owner.post(URL).send(coupon({ code: 'PAUSED', active: false }));

    const all = (await owner.get(URL)).body.data;
    expect(all.counts).toEqual({ all: 4, live: 1, scheduled: 1, ended: 2 });
    const ended = (await owner.get(`${URL}?tab=ended`)).body.data.items.map((c) => c.code);
    expect(ended.sort()).toEqual(['OLD', 'PAUSED']);
    const found = (await owner.get(`${URL}?q=lat`)).body.data.items.map((c) => c.code);
    expect(found).toEqual(['LATER']);
  });

  it('checks the rules for each kind of code', async () => {
    const cases = [
      [{ code: 'no' }, 'COUPON_CODE_FORMAT', 'code'],
      [{ type: 'magic' }, 'COUPON_TYPE_REQUIRED', 'type'],
      [{ value: 95 }, 'NUMBER_BETWEEN', 'value', { min: 1, max: 90 }],
      [{ value: '' }, 'NUMBER_REQUIRED', 'value'],
      [{ type: 'flat', value: 2000, minOrder: 1499 }, 'COUPON_DISCOUNT_TOO_BIG', 'value'],
      [{ startsOn: '2026-12-20', endsOn: '2026-12-10' }, 'END_BEFORE_START', 'endsOn'],
      [{ usageLimit: 0 }, 'NUMBER_FROM', 'usageLimit', { min: 1 }],
    ];
    for (const [change, code, field, params] of cases) {
      const res = await owner.post(URL).send(coupon(change));
      expect(res.status, code).toBe(422);
      expect(res.body.error).toMatchObject({ code, field, ...(params && { params }) });
    }
    // Free delivery needs no amount.
    const ship = await owner
      .post(URL)
      .send(coupon({ code: 'FREESHIP', type: 'shipping', value: '' }));
    expect(ship.body.data).toMatchObject({ value: 0, maxDiscount: null });
  });

  it('edits, renames and deletes an unused code', async () => {
    const { body } = await owner.post(URL).send(coupon());
    const id = body.data.id;
    const edited = await owner.put(`${URL}/${id}`).send(coupon({ code: 'HELLO15', value: 15 }));
    expect(edited.body.data).toMatchObject({ code: 'HELLO15', value: 15 });
    expect((await owner.delete(`${URL}/${id}`)).status).toBe(200);
    expect((await owner.get(`${URL}/${id}`)).status).toBe(404);
  });

  it('hides sales figures from people who may not see them, and is not for staff', async () => {
    vi.useRealTimers();
    const manager = await signedIn(await addMember({ email: 'm@shop.test', role: 'manager' }));
    await manager.post(URL).send(coupon());
    expect((await manager.get(URL)).body.data.items[0].sales).toBe(0);

    const staff = await signedIn(await addMember({ email: 's@shop.test', role: 'staff' }));
    expect((await staff.get(URL)).status).toBe(403);
  });
});
