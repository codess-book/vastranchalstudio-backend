/**
 * Expected (operational) error: something the client can be told about,
 * e.g. "product not found". Anything else that reaches the error handler is
 * treated as a bug and answered with a generic 500.
 *
 * Throw it from anywhere: Express 5 forwards errors from async handlers to
 * the error middleware automatically, so no try/catch or asyncHandler needed.
 *
 * The client shows `code` in the reader's language (the admin's errors.json),
 * filled in with `params`; `message` is English for logs and for clients that
 * don't know the code yet. `field` names the form field it belongs to.
 *
 *   throw AppError.conflict('COUPON_CODE_TAKEN', 'Coupon code already exists', {
 *     field: 'code',
 *     params: { code: 'FESTIVE15' },
 *   });
 */
export class AppError extends Error {
  constructor(statusCode, code, message, { field, params, details } = {}) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.field = field;
    this.params = params;
    this.details = details;
  }

  static badRequest(code = 'BAD_REQUEST', message = 'Bad request', extra) {
    return new AppError(400, code, message, extra);
  }

  static unauthorized(code = 'UNAUTHORIZED', message = 'Authentication required', extra) {
    return new AppError(401, code, message, extra);
  }

  static forbidden(code = 'FORBIDDEN', message = 'You do not have permission to do this', extra) {
    return new AppError(403, code, message, extra);
  }

  static notFound(code = 'NOT_FOUND', message = 'Resource not found', extra) {
    return new AppError(404, code, message, extra);
  }

  static conflict(code = 'CONFLICT', message = 'Resource already exists', extra) {
    return new AppError(409, code, message, extra);
  }

  /** A business rule refused the request, e.g. "MRP below price". */
  static unprocessable(code, message, extra) {
    return new AppError(422, code, message, extra);
  }

  /** Input failed its schema. details: [{ field, code, message, params? }] */
  static validation(details, { code = 'VALIDATION_ERROR', field, params } = {}) {
    return new AppError(422, code, 'Validation failed', { field, params, details });
  }

  static tooManyRequests(
    code = 'TOO_MANY_REQUESTS',
    message = 'Too many requests, please try again later',
    extra,
  ) {
    return new AppError(429, code, message, extra);
  }
}
