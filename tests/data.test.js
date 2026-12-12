import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { listActivity, recordActivity } from '../src/modules/activity/activity.service.js';
import { Activity } from '../src/modules/activity/activity.model.js';
import { paginate, paginateArray } from '../src/utils/pagination.js';
import { withTransaction } from '../src/utils/transaction.js';

const Item = mongoose.model('DataTestItem', new mongoose.Schema({ n: Number }));
const id = () => new mongoose.Types.ObjectId();

describe('paginate', () => {
  it('returns one page with totals', async () => {
    await Item.insertMany(Array.from({ length: 7 }, (_, n) => ({ n })));
    const result = await paginate(Item, {}, { page: 2, pageSize: 3, sort: { n: 1 } });
    expect(result.items.map((i) => i.n)).toEqual([3, 4, 5]);
    expect(result.pagination).toEqual({ page: 2, pageSize: 3, total: 7, pageCount: 3 });
  });

  it('gives the last page for a page past the end, and page 1 for an empty list', async () => {
    await Item.insertMany([{ n: 1 }, { n: 2 }]);
    const past = await paginate(Item, {}, { page: 9, pageSize: 1, sort: { n: 1 } });
    expect(past.pagination.page).toBe(2);
    expect(past.items.map((i) => i.n)).toEqual([2]);
    const empty = await paginate(Item, { n: 99 });
    expect(empty).toEqual({
      items: [],
      pagination: { page: 1, pageSize: 25, total: 0, pageCount: 1 },
    });
  });

  it('pages a list in memory the same way', () => {
    expect(paginateArray([1, 2, 3], { page: 2, pageSize: 2 })).toEqual({
      items: [3],
      pagination: { page: 2, pageSize: 2, total: 3, pageCount: 2 },
    });
  });
});

describe('withTransaction', () => {
  it('keeps every write when it succeeds', async () => {
    await withTransaction(async (session) => {
      await Item.create([{ n: 1 }], { session });
      await Item.create([{ n: 2 }], { session });
    });
    expect(await Item.countDocuments()).toBe(2);
  });

  it('undoes every write when anything fails', async () => {
    await expect(
      withTransaction(async (session) => {
        await Item.create([{ n: 1 }], { session });
        throw new Error('stock ran out');
      }),
    ).rejects.toThrow('stock ran out');
    expect(await Item.countDocuments()).toBe(0);
  });
});

describe('activity log', () => {
  it('records who did what, by id', async () => {
    const adminId = id();
    const target = { kind: 'order', id: id() };
    await recordActivity(
      { admin: { id: adminId, role: 'staff' }, id: 'req-1' },
      { action: 'order.shipped', target, data: { courier: 'Delhivery' } },
    );
    const [entry] = await Activity.find().lean();
    expect(entry).toMatchObject({
      actor: { kind: 'admin', id: adminId },
      action: 'order.shipped',
      target,
      data: { courier: 'Delhivery' },
      requestId: 'req-1',
    });
    expect(entry.createdAt).toBeInstanceOf(Date);
  });

  it('marks webhook and job actions as the system', async () => {
    const entry = await recordActivity(null, {
      action: 'payment.captured',
      target: { kind: 'order', id: id() },
    });
    expect(entry.actor.kind).toBe('system');
  });

  it('lists one thing’s history, newest first', async () => {
    const target = { kind: 'order', id: id() };
    await recordActivity(null, { action: 'order.placed', target });
    await recordActivity(null, { action: 'order.confirmed', target });
    await recordActivity(null, { action: 'order.placed', target: { kind: 'order', id: id() } });
    const { items, pagination } = await listActivity(target);
    expect(items.map((a) => a.action)).toEqual(['order.confirmed', 'order.placed']);
    expect(pagination.total).toBe(2);
  });

  it('disappears with the change when the transaction fails', async () => {
    await expect(
      withTransaction(async (session) => {
        await recordActivity(
          null,
          { action: 'order.cancelled', target: { kind: 'order', id: id() } },
          { session },
        );
        throw new Error('refund failed');
      }),
    ).rejects.toThrow();
    expect(await Activity.countDocuments()).toBe(0);
  });
});
