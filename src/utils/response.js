/**
 * Every successful response has the same shape, which the frontend's
 * apiClient relies on:
 *   { success: true, data, meta? }
 */
export function sendSuccess(res, { data = null, meta, statusCode = 200 } = {}) {
  const body = { success: true, data };
  if (meta) body.meta = meta;
  return res.status(statusCode).json(body);
}

export function sendCreated(res, data) {
  return sendSuccess(res, { data, statusCode: 201 });
}
