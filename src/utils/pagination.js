import { PAGE_SIZE } from './schemas.js';

/**
 * One page of a list, in the shape every client expects:
 *   { items, pagination: { page, pageSize, total, pageCount } }
 * A page past the end gives the last page, never an empty list with
 * results behind it (someone deleted items while another person paged).
 *
 *   const result = await paginate(Product, { status: 'active' }, {
 *     page, pageSize, sort: { updatedAt: -1 }, select: 'name price',
 *   });
 */
export async function paginate(
  Model,
  filter = {},
  { page = 1, pageSize = PAGE_SIZE, sort = { _id: -1 }, select, populate, lean = true } = {},
) {
  const total = await Model.countDocuments(filter);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pageCount);

  let query = Model.find(filter)
    .sort(sort)
    .skip((current - 1) * pageSize)
    .limit(pageSize);
  if (select) query = query.select(select);
  if (populate) query = query.populate(populate);
  if (lean) query = query.lean();

  return {
    items: await query,
    pagination: { page: current, pageSize, total, pageCount },
  };
}

/** The same shape for a list already in memory (small lists, merged results). */
export function paginateArray(list, { page = 1, pageSize = PAGE_SIZE } = {}) {
  const total = list.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pageCount);
  return {
    items: list.slice((current - 1) * pageSize, current * pageSize),
    pagination: { page: current, pageSize, total, pageCount },
  };
}
