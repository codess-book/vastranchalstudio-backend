import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

/**
 * Converts known library errors into AppErrors so clients always get the
 * same error shape:
 *   { success: false, error: { code, message, details? }, requestId }
 */
function normalize(err) {
  if (err instanceof AppError) return err;

  if (err instanceof ZodError) {
    return AppError.validation(
      err.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
    );
  }

  if (err instanceof mongoose.Error.ValidationError) {
    return AppError.validation(
      Object.values(err.errors).map((e) => ({ field: e.path, message: e.message })),
    );
  }

  if (err instanceof mongoose.Error.CastError) {
    return AppError.badRequest(`Invalid value for ${err.path}`);
  }

  // Unique index violation, e.g. an email that is already registered.
  if (err?.code === 11000) {
    const fields = Object.keys(err.keyValue ?? {});
    return AppError.conflict(`${fields.join(', ') || 'Value'} already exists`, { fields });
  }

  // Malformed JSON body or body over the size limit (from express.json()).
  if (err?.type === 'entity.parse.failed') return AppError.badRequest('Malformed JSON body');
  if (err?.type === 'entity.too.large') {
    return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  }

  return null;
}

// Express recognises error middleware by its four arguments: keep `_next`.
export function errorHandler(err, req, res, _next) {
  const known = normalize(err);

  if (known) {
    req.log.warn({ code: known.code, statusCode: known.statusCode }, known.message);
  } else {
    req.log.error({ err }, 'Unhandled error');
  }

  const error = known ?? new AppError(500, 'INTERNAL_ERROR', 'Something went wrong');
  const body = {
    success: false,
    error: { code: error.code, message: error.message },
    requestId: req.id,
  };
  if (error.details) body.error.details = error.details;
  // Stack traces help locally but must never reach real users.
  if (!known && !env.isProd) body.error.stack = err?.stack;

  res.status(error.statusCode).json(body);
}
